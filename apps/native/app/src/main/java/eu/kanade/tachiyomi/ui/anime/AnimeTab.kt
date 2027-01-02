package eu.kanade.tachiyomi.ui.anime

import eu.kanade.tachiyomi.data.anime.TwNsfw
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.NewReleases
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.TravelExplore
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
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.activity.compose.BackHandler
import cafe.adriel.voyager.core.model.rememberScreenModel
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.Navigator
import cafe.adriel.voyager.navigator.currentOrThrow
import cafe.adriel.voyager.navigator.tab.LocalTabNavigator
import cafe.adriel.voyager.navigator.tab.TabOptions
import eu.kanade.presentation.browse.ExtensionScreen
import eu.kanade.presentation.more.settings.screen.browse.ExtensionStoresScreen
import eu.kanade.presentation.updates.UpdatesSeriesRow
import eu.kanade.presentation.util.Tab
import eu.kanade.tachiyomi.extension.model.Extension
import eu.kanade.tachiyomi.ui.browse.extension.ExtensionFilterScreen
import eu.kanade.tachiyomi.ui.browse.extension.ExtensionsScreenModel
import eu.kanade.tachiyomi.ui.browse.extension.details.ExtensionDetailsScreen
import eu.kanade.tachiyomi.ui.webview.WebViewScreen
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import kotlinx.coroutines.launch
import tachiyomi.domain.updates.service.UpdatesPreferences
import tachiyomi.presentation.core.util.collectAsState
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.text.DateFormat
import java.util.Date

/**
 * Tachiyomi Web: anime, from Aniyomi extensions running on this phone. They install like manga extensions, but are
 * listed here (Extensions page, with their own stores), apart from Browse. The library syncs with the website's
 * Anime section through the Tachiyomi Web account.
 */
private const val SOURCES = 3
private const val EXTENSIONS = 4

/**
 * The anime side of Library, Updates, History and Browse (see [MediaMode]): what was the Anime tab's pages,
 * each shown by its own bottom tab when the switch is on Anime.
 */
object AnimeTab {
    const val LIBRARY = 0
    const val UPDATES = 1
    const val HISTORY = 2
    const val BROWSE = 3

    /** Sources or Extensions, the last one open on Browse's anime side. */
    private val browsePage = mutableStateOf(0)
    internal val libraryCategory = mutableStateOf(-1L)

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    fun Section(section: Int, host: cafe.adriel.voyager.core.screen.Screen) {
        StartAnimeSync()
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val browse = section == BROWSE
        val titles = if (browse) listOf("Sources", "Extensions") else listOf("")
        val navigator = LocalNavigator.currentOrThrow
        val tabNavigator = LocalTabNavigator.current
        val extensions = host.rememberScreenModel(tag = "anime") { ExtensionsScreenModel(anime = true) }
        val extState by extensions.state.collectAsState()
        val pager = rememberPagerState(initialPage = if (browse) browsePage.value else 0) { titles.size }
        /** The old page number (Library 0 … Extensions 4) of a page here. */
        fun pageOf(i: Int) = if (browse) SOURCES + i else section
        val current = pageOf(pager.currentPage)
        var updating by remember { mutableStateOf<Pair<Int, Int>?>(null) }
        val syncState by AnimeSync.state.collectAsState()
        var showLibraryOptions by remember { mutableStateOf(false) }
        if (showLibraryOptions) AnimeLibraryOptions.Dialog { showLibraryOptions = false }

        LaunchedEffect(pager.currentPage) { if (browse) browsePage.value = pager.currentPage }
        // the splash screen waits for the first tab to draw (as the manga tabs do)
        LaunchedEffect(Unit) { (context as? eu.kanade.tachiyomi.ui.main.MainActivity)?.ready = true }

        Scaffold(
            topBar = {
                Column {
                    val onExtensions = current == EXTENSIONS
                    val query = extState.searchQuery
                    BackHandler(enabled = onExtensions && query != null) { extensions.search(null) }
                    TopAppBar(
                        title = {
                            if (onExtensions && query != null) {
                                TextField(
                                    value = query,
                                    onValueChange = extensions::search,
                                    placeholder = { Text("Search extensions…") },
                                    singleLine = true,
                                    colors = TextFieldDefaults.colors(
                                        focusedContainerColor = Color.Transparent,
                                        unfocusedContainerColor = Color.Transparent,
                                    ),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            } else if (section == LIBRARY) {
                                TitleWithMediaMode("Library")
                            } else {
                                Column {
                                    Text(if (section == UPDATES) "Updates" else if (section == HISTORY) "History" else "Browse", maxLines = 1)
                                    Text("Anime", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                        },
                        actions = {
                            if (onExtensions) {
                                if (query == null) {
                                    IconButton(onClick = { extensions.search("") }) {
                                        Icon(Icons.Outlined.Search, contentDescription = "Search")
                                    }
                                } else {
                                    IconButton(onClick = { extensions.search(null) }) {
                                        Icon(Icons.Outlined.Close, contentDescription = "Close search")
                                    }
                                }
                                IconButton(onClick = { navigator.push(ExtensionFilterScreen()) }) {
                                    Icon(Icons.Outlined.FilterList, contentDescription = "Languages")
                                }
                                IconButton(onClick = { navigator.push(ExtensionStoresScreen(anime = true)) }) {
                                    Icon(Icons.Outlined.Settings, contentDescription = "Anime extension stores")
                                }
                                return@TopAppBar
                            }
                            if (current == SOURCES) {
                                IconButton(onClick = { navigator.push(AnimeGlobalSearchScreen()) }) {
                                    Icon(Icons.Outlined.TravelExplore, contentDescription = "Search all anime sources")
                                }
                            }
                            if (current == 0) {
                                IconButton(onClick = { showLibraryOptions = true }) {
                                    Icon(Icons.Outlined.FilterList, contentDescription = "Filter, sort and display")
                                }
                            }
                            val syncNow: () -> Unit = {
                                    scope.launch {
                                        if (!AnimeSync.sync()) {
                                            val s = AnimeSync.state.value
                                            val msg = if (s is AnimeSync.State.Failed) "Sync failed: ${s.message}" else "Sync failed"
                                            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                                        }
                                    }
                                    Unit
                            }
                            if (current == UPDATES) {
                                if (AnimeSync.enabled) {
                                    IconButton(onClick = { navigator.push(SeasonScreen()) }) {
                                        Icon(Icons.Outlined.NewReleases, contentDescription = "This season's anime")
                                    }
                                }
                                IconButton(onClick = { navigator.push(mihon.feature.upcoming.UpcomingScreen()) }) {
                                    Icon(Icons.Outlined.CalendarMonth, contentDescription = "Upcoming releases")
                                }
                            }
                            if (AnimeSync.enabled && (current == UPDATES || current == HISTORY)) {
                                IconButton(onClick = syncNow) {
                                    Icon(Icons.Outlined.Sync, contentDescription = "Sync with the website")
                                }
                            }
                            if (current <= UPDATES) IconButton(
                                enabled = updating == null,
                                onClick = {
                                    scope.launch {
                                        updating = 0 to 0
                                        val r = AnimeLibrary.updateLibrary { d, t -> updating = d to t }
                                        updating = null
                                        eu.kanade.tachiyomi.data.anime.AnimeSettings.autoDownload(context, r.fresh)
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
                            // the library's other actions in a menu, so the Manga/Anime button keeps its room
                            if (current == LIBRARY) {
                                var menu by remember { mutableStateOf(false) }
                                Box {
                                    IconButton(onClick = { menu = true }) {
                                        Icon(Icons.Outlined.MoreVert, contentDescription = "More options")
                                    }
                                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                        if (AnimeSync.enabled) DropdownMenuItem(text = { Text("This season's anime") }, onClick = { menu = false; navigator.push(SeasonScreen()) })
                                        DropdownMenuItem(text = { Text("Edit categories") }, onClick = { menu = false; navigator.push(AnimeCategoriesScreen()) })
                                        DropdownMenuItem(text = { Text("Anime settings") }, onClick = { menu = false; navigator.push(AnimeSettingsScreen()) })
                                        if (AnimeSync.enabled) DropdownMenuItem(text = { Text("Sync with the website") }, onClick = { menu = false; syncNow() })
                                    }
                                }
                            }
                        },
                    )
                    if (browse) PrimaryTabRow(selectedTabIndex = pager.currentPage) {
                        titles.forEachIndexed { i, t ->
                            Tab(
                                selected = pager.currentPage == i,
                                onClick = { scope.launch { pager.animateScrollToPage(i) } },
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(t, maxLines = 1)
                                        if (pageOf(i) == EXTENSIONS && extState.updates > 0) {
                                            Spacer(Modifier.width(4.dp))
                                            Badge { Text(extState.updates.toString()) }
                                        }
                                    }
                                },
                            )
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
                when (pageOf(i)) {
                    0 -> LibraryPage {
                        browsePage.value = 0
                        tabNavigator.current = eu.kanade.tachiyomi.ui.browse.BrowseTab
                    }
                    1 -> UpdatesPage()
                    2 -> HistoryPage()
                    SOURCES -> SourcesPage { scope.launch { pager.animateScrollToPage(1) } }
                    else -> ExtensionScreen(
                        state = extState,
                        contentPadding = PaddingValues(),
                        searchQuery = extState.searchQuery,
                        onLongClickItem = { e ->
                            if (e is Extension.Available) extensions.installExtension(e) else extensions.uninstallExtension(e)
                        },
                        onClickItemCancel = extensions::cancelInstallUpdateExtension,
                        onOpenWebView = { e ->
                            e.sources.firstOrNull()?.let { navigator.push(WebViewScreen(url = it.baseUrl, initialTitle = it.name, sourceId = it.id)) }
                        },
                        onInstallExtension = extensions::installExtension,
                        onUninstallExtension = extensions::uninstallExtension,
                        onUpdateExtension = extensions::updateExtension,
                        onTrustExtension = extensions::trustExtension,
                        onOpenExtension = { navigator.push(ExtensionDetailsScreen(it.pkgName)) },
                        onClickUpdateAll = extensions::updateAllExtensions,
                        onRefresh = extensions::findAvailableExtensions,
                    )
                }
            }
        }
    }
}

@Composable
private fun LibraryPage(onBrowse: () -> Unit) {
    val navigator = LocalNavigator.currentOrThrow
    val context = LocalContext.current
    val library by rememberAnimeQuery {
        val db = AnimeLibrary.db
        val history = AnimeLibrary.shownHistory()
        val watched = HashMap<String, Long>()
        history.forEach { h -> if (h.lastWatched > (watched[h.animeId] ?: 0L)) watched[h.animeId] = h.lastWatched }
        val entries = AnimeLibrary.shownLibrary().map { a -> AnimeLibraryOptions.Entry(a, db.episodes(a.id), watched[a.id] ?: 0L) }
        // Continue watching: the episode you stopped in, or the next one not watched yet, latest shows first
        val resume = AnimeLibrary.resume(history, 12).map { it.first to it.second }
        Triple(entries, db.categories().filter { c -> !c.hidden && (c.nsfw == TwNsfw.on.value || entries.any { c.id in it.anime.categories }) }, resume)
    }
    val (all, categories, resume) = library ?: return
    if (all.isEmpty()) {
        Empty("Your anime library is empty", "Find something in Sources and add it to your library.", "Sources", onBrowse)
        return
    }
    // category tabs, as on the website: "Default" holds what's in none of them
    val known = categories.map { it.id }.toSet()
    val tabs = buildList {
        if (all.any { e -> e.anime.categories.none { it in known } }) add(0L to "Default")
        categories.forEach { add(it.id to it.name) }
    }
    var current by AnimeTab.libraryCategory
    val index = tabs.indexOfFirst { it.first == current }.coerceAtLeast(0)
    val inTab = if (tabs.size < 2) {
        all
    } else {
        val id = tabs[index].first
        all.filter { e -> if (id == 0L) e.anime.categories.none { it in known } else id in e.anime.categories }
    }
    // read the options so the list follows their changes
    AnimeLibraryOptions.sort.value; AnimeLibraryOptions.desc.value; AnimeLibraryOptions.unwatched.value
    AnimeLibraryOptions.started.value; AnimeLibraryOptions.completed.value
    val list = AnimeLibraryOptions.apply(inTab)
    val asList = AnimeLibraryOptions.list.value
    Column(Modifier.fillMaxSize()) {
        if (tabs.size >= 2) {
            ScrollableTabRow(selectedTabIndex = index, edgePadding = 0.dp) {
                tabs.forEachIndexed { i, (id, name) ->
                    Tab(selected = i == index, onClick = { current = id }, text = { Text(name, maxLines = 1) })
                }
            }
        }
        LazyVerticalGrid(
            columns = if (asList) GridCells.Fixed(1) else GridCells.Adaptive(110.dp),
            contentPadding = PaddingValues(8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            if (AnimeLibraryOptions.continueRow.value && resume.isNotEmpty()) {
                item(key = "continue", span = { androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan) }) {
                    Column {
                        Text("Continue watching", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 4.dp, bottom = 6.dp))
                        // the latest show comes first: a list that changed (synced, watched) starts from it, not part-scrolled
                        val rowState = androidx.compose.foundation.lazy.rememberLazyListState()
                        LaunchedEffect(resume.firstOrNull()?.first?.id) { rowState.scrollToItem(0) }
                        androidx.compose.foundation.lazy.LazyRow(state = rowState, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            items(resume, key = { it.first.id }) { (a, e) ->
                                Column(
                                    Modifier.width(100.dp).clickable { context.startActivity(AnimePlayerActivity.intent(context, e.id)) },
                                ) {
                                    AnimeCover(a.coverUrl, a.source, Modifier.fillMaxWidth())
                                    Text(a.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        AnimeLibrary.label(e) + if (e.lastSecondSeen > 0) " · ${AnimeLibrary.formatSeconds(e.lastSecondSeen)}" else "",
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }
            items(list, key = { it.anime.id }) { e ->
                val a = e.anime
                if (asList) {
                    Row(
                        Modifier.fillMaxWidth().clickable { navigator.push(AnimeDetailsScreen(a.id)) }.padding(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AnimeCover(a.coverUrl, a.source, Modifier.width(48.dp))
                        Text(a.title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(horizontal = 12.dp))
                        if (e.unseen > 0) Badge { Text("${e.unseen}") }
                    }
                } else {
                    Column(Modifier.clickable { navigator.push(AnimeDetailsScreen(a.id)) }) {
                        Box {
                            AnimeCover(a.coverUrl, a.source, Modifier.fillMaxWidth())
                            if (e.unseen > 0) Badge(Modifier.align(Alignment.TopStart).padding(4.dp)) { Text("${e.unseen}") }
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
    }
}

/** New episodes of the shows in the library, newest first and by day (as the website's Updates → Anime). */
@Composable
private fun UpdatesPage() {
    val context = LocalContext.current
    val navigator = LocalNavigator.currentOrThrow
    val rows by rememberAnimeQuery {
        val db = AnimeLibrary.db
        AnimeLibrary.shownLibrary().flatMap { a -> db.episodes(a.id).filter { it.dateFetch > a.dateAdded }.map { a to it } }
            .sortedWith(compareByDescending<Pair<eu.kanade.tachiyomi.data.anime.AnimeRec, eu.kanade.tachiyomi.data.anime.EpisodeRec>> { it.second.dateFetch }.thenBy { it.second.sourceOrder })
            .take(500)
    }
    val list = rows ?: return
    if (list.isEmpty()) {
        Empty("No new episodes", "New episodes of the anime in your library show up here after a check (the refresh button).", null, null)
        return
    }
    val fmt = remember { DateFormat.getDateInstance(DateFormat.MEDIUM) }
    val downloads by eu.kanade.tachiyomi.data.anime.AnimeDownloads.states.collectAsState()
    val groups = list.groupBy { fmt.format(Date(it.second.dateFetch)) }
    val bySeries by remember { Injekt.get<UpdatesPreferences>().bySeries }.collectAsState()
    var opened by rememberSaveable { mutableStateOf(listOf<String>()) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        groups.forEach { (day, items) ->
            item(key = "day|$day") {
                Text(
                    day,
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            items.groupBy { if (bySeries) it.first.id else it.second.id }.forEach { (id, group) ->
                val key = "series|$day|$id"
                if (group.size > 1) {
                    val (a) = group.first()
                    item(key = key) {
                        val unseen = group.filter { !it.second.seen }
                        UpdatesSeriesRow(
                            title = a.title,
                            count = "${group.size} episodes",
                            left = unseen.size,
                            all = group.size,
                            leftWord = "unseen",
                            open = key in opened,
                            onClick = { opened = if (key in opened) opened - key else opened + key },
                            playLabel = "Watch the first of them",
                            onPlay = unseen.minByOrNull { it.second.episodeNumber }?.let { first ->
                                { context.startActivity(AnimePlayerActivity.intent(context, first.second.id)) }
                            },
                        ) {
                            Box(Modifier.width(48.dp).clickable { navigator.push(AnimeDetailsScreen(a.id)) }) {
                                AnimeCover(a.coverUrl, a.source, Modifier.fillMaxWidth())
                            }
                        }
                    }
                }
                if (group.size == 1 || key in opened) {
                    items(group, key = { it.second.id }) { (a, ep) ->
                        UpdateRow(a, ep, downloads[ep.id], inside = group.size > 1)
                    }
                }
            }
        }
    }
}

/** [inside]: under its series' row, so no cover or title again */
@Composable
private fun UpdateRow(
    a: eu.kanade.tachiyomi.data.anime.AnimeRec,
    ep: eu.kanade.tachiyomi.data.anime.EpisodeRec,
    download: eu.kanade.tachiyomi.data.anime.AnimeDownloads.State?,
    inside: Boolean,
) {
    val context = LocalContext.current
    val navigator = LocalNavigator.currentOrThrow
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { context.startActivity(AnimePlayerActivity.intent(context, ep.id)) }
            .padding(horizontal = 16.dp, vertical = if (inside) 0.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (inside) {
            Spacer(Modifier.width(52.dp))
        } else {
            Box(Modifier.width(48.dp).clickable { navigator.push(AnimeDetailsScreen(a.id)) }) {
                AnimeCover(a.coverUrl, a.source, Modifier.fillMaxWidth())
            }
        }
        val dim = if (ep.seen) 0.45f else 1f
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            if (!inside) Text(a.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface.copy(alpha = dim))
            Text(
                AnimeLibrary.label(ep) + if (!ep.seen && ep.lastSecondSeen > 0) " · stopped at ${AnimeLibrary.formatSeconds(ep.lastSecondSeen)}" else "",
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = dim),
            )
        }
        EpisodeDownloadButton(a, ep, download)
    }
}

@Composable
private fun HistoryPage() {
    val context = LocalContext.current
    val navigator = LocalNavigator.currentOrThrow
    val rows by rememberAnimeQuery {
        val db = AnimeLibrary.db
        val seen = HashSet<String>()
        AnimeLibrary.shownHistory().filter { seen.add(it.animeId) }.mapNotNull { h ->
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
private fun SourcesPage(openExtensions: () -> Unit) {
    val navigator = LocalNavigator.currentOrThrow
    val installed by AnimeSources.entries.collectAsState()
    val nsfw by TwNsfw.changes.collectAsState(null)
    val entries = remember(installed, nsfw) { installed.filter { TwNsfw.sourceShown(it.source.id) } }
    if (entries.isEmpty()) {
        Empty(
            "No anime extensions yet",
            "Add an Aniyomi extension store under Extensions (the settings button at the top), then install anime extensions there.",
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
                val icon = e.extension?.icon
                if (icon != null) {
                    Image(
                        painter = remember(icon) { BitmapPainter(icon.toImageBitmap()) },
                        contentDescription = null,
                        modifier = Modifier.size(40.dp),
                    )
                } else if (e.source.id == eu.kanade.tachiyomi.data.anime.TwLocalVideos.ID) {
                    Image(androidx.compose.ui.res.painterResource(eu.kanade.tachiyomi.R.drawable.ic_local_videos), contentDescription = null, modifier = Modifier.size(40.dp))
                } else {
                    Icon(Icons.Outlined.Extension, contentDescription = null, modifier = Modifier.size(40.dp))
                }
                Column(Modifier.weight(1f).padding(start = 16.dp)) {
                    Text(e.source.name, fontWeight = FontWeight.SemiBold)
                    Text(
                        listOfNotNull(languageName(e.source.lang).ifBlank { null }, if (e.extension?.isNsfw == true) "18+" else null).joinToString(" · "),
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
