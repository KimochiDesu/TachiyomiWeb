package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material.icons.filled.DisabledByDefault
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.animesource.model.AnimeFilter
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.ui.webview.WebViewActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Tachiyomi Web: an anime source's popular, latest or search results (with the source's filters). */
class AnimeSourceScreen(private val sourceId: Long, private val latest: Boolean = false) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val source = remember { AnimeSources.get(sourceId) }
        if (source == null) {
            Scaffold(topBar = { TopAppBar(title = { Text("Anime") }, navigationIcon = { Back() }) }) {
                Box(Modifier.padding(it)) { Empty("This extension isn't installed", "Install it again in Browse → Extensions.", null, null) }
            }
            return
        }

        var mode by remember { mutableStateOf(if (latest) "latest" else "popular") }
        var query by remember { mutableStateOf("") }
        var searching by remember { mutableStateOf(false) }
        var filters by remember { mutableStateOf(runCatching { source.getFilterList() }.getOrDefault(AnimeFilterList())) }
        var showFilters by remember { mutableStateOf(false) }

        val items = remember { mutableStateListOf<SAnime>() }
        var page by remember { mutableIntStateOf(0) }
        var hasNext by remember { mutableStateOf(true) }
        var loading by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        var generation by remember { mutableIntStateOf(0) }
        var job by remember { mutableStateOf<Job?>(null) }

        fun loadMore() {
            if (loading || !hasNext) return
            loading = true
            error = null
            val gen = generation
            val next = page + 1
            job = scope.launch {
                try {
                    val r = withContext(Dispatchers.IO) {
                        when (mode) {
                            "latest" -> source.getLatestUpdates(next)
                            "search" -> source.getSearchAnime(next, query, filters)
                            else -> source.getPopularAnime(next)
                        }
                    }
                    if (gen != generation) return@launch
                    val known = items.map { it.url }.toHashSet()
                    items.addAll(r.animes.filter { known.add(it.url) })
                    page = next
                    hasNext = r.hasNextPage && r.animes.isNotEmpty()
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    if (gen == generation) error = e.message ?: e::class.java.simpleName
                } finally {
                    if (gen == generation) loading = false
                }
            }
        }

        fun restart(newMode: String) {
            job?.cancel()
            generation++
            mode = newMode
            items.clear()
            page = 0
            hasNext = true
            loading = false
            error = null
            loadMore()
        }

        LaunchedEffect(Unit) { if (items.isEmpty()) loadMore() }

        val grid = rememberLazyGridState()
        LaunchedEffect(grid) {
            snapshotFlow { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
                .distinctUntilChanged()
                .filter { it >= items.size - 6 }
                .collect { loadMore() }
        }

        Scaffold(
            topBar = {
                Column {
                    TopAppBar(
                        navigationIcon = {
                            IconButton(onClick = {
                                if (searching) {
                                    searching = false
                                    if (mode == "search") restart(if (latest) "latest" else "popular")
                                } else {
                                    navigator.pop()
                                }
                            }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                        },
                        title = {
                            if (searching) {
                                TextField(
                                    value = query,
                                    onValueChange = { query = it },
                                    placeholder = { Text("Search ${source.name}") },
                                    singleLine = true,
                                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                                    keyboardActions = KeyboardActions(onSearch = { restart("search") }),
                                    colors = TextFieldDefaults.colors(
                                        focusedContainerColor = Color.Transparent,
                                        unfocusedContainerColor = Color.Transparent,
                                    ),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            } else {
                                Text(source.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        },
                        actions = {
                            if (searching && query.isNotEmpty()) {
                                IconButton(onClick = { query = "" }) { Icon(Icons.Outlined.Close, contentDescription = "Clear") }
                            }
                            if (!searching) {
                                IconButton(onClick = { searching = true }) { Icon(Icons.Outlined.Search, contentDescription = "Search") }
                            }
                            if (source is eu.kanade.tachiyomi.animesource.ConfigurableAnimeSource) {
                                IconButton(onClick = {
                                    navigator.push(eu.kanade.tachiyomi.ui.browse.extension.details.SourcePreferencesScreen(source.id))
                                }) { Icon(Icons.Outlined.Settings, contentDescription = "Source settings") }
                            }
                            val http = source as? AnimeHttpSource
                            if (http != null) {
                                IconButton(onClick = {
                                    context.startActivity(WebViewActivity.newIntent(context, http.baseUrl, source.id, source.name))
                                }) { Icon(Icons.Outlined.Public, contentDescription = "Open in WebView") }
                            }
                        },
                    )
                    Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = mode == "popular", onClick = { restart("popular") }, label = { Text("Popular") })
                        if (source.supportsLatest) {
                            FilterChip(selected = mode == "latest", onClick = { restart("latest") }, label = { Text("Latest") })
                        }
                        if (filters.isNotEmpty()) {
                            FilterChip(
                                selected = mode == "search",
                                onClick = { showFilters = true },
                                label = { Text("Filter") },
                                leadingIcon = { Icon(Icons.Outlined.FilterList, contentDescription = null) },
                            )
                        }
                    }
                }
            },
        ) { padding ->
            Box(Modifier.padding(padding).fillMaxSize()) {
                if (items.isEmpty() && error != null) {
                    Column(Modifier.align(Alignment.Center).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(error!!, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                        OutlinedButton(onClick = { loadMore() }, modifier = Modifier.padding(top = 12.dp)) { Text("Retry") }
                    }
                } else if (items.isEmpty() && !loading && !hasNext) {
                    Empty("Nothing found", "Try another search or other filters.", null, null)
                } else {
                    LazyVerticalGrid(
                        state = grid,
                        columns = GridCells.Adaptive(110.dp),
                        contentPadding = PaddingValues(8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        itemsIndexed(items, key = { i, a -> "$i|${a.url}" }) { _, a ->
                            Column(
                                Modifier.clickable {
                                    scope.launch {
                                        val rec = withContext(Dispatchers.IO) { AnimeLibrary.upsert(source.id, a) }
                                        navigator.push(AnimeDetailsScreen(rec.id))
                                    }
                                },
                            ) {
                                AnimeCover(runCatching { a.thumbnail_url }.getOrNull(), source.id, Modifier.fillMaxWidth())
                                Text(
                                    a.title,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    style = MaterialTheme.typography.bodySmall,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                            }
                        }
                        if (loading || error != null) {
                            item(span = { GridItemSpan(maxLineSpan) }) {
                                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                                    if (loading) {
                                        CircularProgressIndicator()
                                    } else {
                                        OutlinedButton(onClick = { loadMore() }) { Text("Retry: ${error.orEmpty()}", maxLines = 1) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if (showFilters) {
            ModalBottomSheet(onDismissRequest = { showFilters = false }) {
                FilterSheet(
                    filters = filters,
                    onReset = { filters = runCatching { source.getFilterList() }.getOrDefault(AnimeFilterList()) },
                    onApply = {
                        showFilters = false
                        restart("search")
                    },
                )
            }
        }
    }

    @Composable
    private fun Back() {
        val navigator = LocalNavigator.currentOrThrow
        IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
    }
}

/** The source's own filters, changed in place (as Aniyomi does). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(filters: AnimeFilterList, onReset: () -> Unit, onApply: () -> Unit) {
    var version by remember { mutableIntStateOf(0) }
    val bump: () -> Unit = { version++ }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = {
                onReset()
                bump()
            }) { Text("Reset") }
            Box(Modifier.weight(1f))
            Button(onClick = onApply) { Text("Filter") }
        }
        HorizontalDivider(Modifier.padding(top = 8.dp))
        // read so changes redraw the list
        @Suppress("UNUSED_EXPRESSION")
        version
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = 32.dp)) {
            filters.forEachIndexed { i, f -> item(key = "$version|$i") { FilterRow(f, bump, nested = false) } }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterRow(f: AnimeFilter<*>, changed: () -> Unit, nested: Boolean) {
    val pad = Modifier.padding(horizontal = if (nested) 32.dp else 16.dp, vertical = 4.dp)
    var tick by remember { mutableIntStateOf(0) }
    val redraw = {
        tick++
        changed()
    }
    @Suppress("UNUSED_EXPRESSION")
    tick
    when (f) {
        is AnimeFilter.Header -> Text(f.name, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = pad.padding(top = 8.dp))
        is AnimeFilter.Separator -> HorizontalDivider(Modifier.padding(vertical = 8.dp))
        is AnimeFilter.CheckBox -> Row(
            Modifier.fillMaxWidth().clickable {
                f.state = !f.state
                redraw()
            }.then(pad),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (f.state) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Text(f.name, modifier = Modifier.padding(start = 12.dp))
        }
        is AnimeFilter.TriState -> Row(
            Modifier.fillMaxWidth().clickable {
                f.state = (f.state + 1) % 3
                redraw()
            }.then(pad),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val icon = when (f.state) {
                AnimeFilter.TriState.STATE_INCLUDE -> Icons.Filled.CheckBox
                AnimeFilter.TriState.STATE_EXCLUDE -> Icons.Filled.DisabledByDefault
                else -> Icons.Filled.CheckBoxOutlineBlank
            }
            val tint = if (f.state == AnimeFilter.TriState.STATE_EXCLUDE) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
            Icon(icon, contentDescription = null, tint = tint)
            Text(f.name, modifier = Modifier.padding(start = 12.dp))
        }
        is AnimeFilter.Text -> OutlinedTextField(
            value = f.state,
            onValueChange = {
                f.state = it
                redraw()
            },
            label = { Text(f.name) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().then(pad),
        )
        is AnimeFilter.Select<*> -> {
            var open by remember { mutableStateOf(false) }
            ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }, modifier = pad) {
                OutlinedTextField(
                    value = f.values.getOrNull(f.state)?.toString().orEmpty(),
                    onValueChange = {},
                    readOnly = true,
                    label = { Text(f.name) },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
                    modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable),
                )
                ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    f.values.forEachIndexed { i, v ->
                        DropdownMenuItem(text = { Text(v.toString()) }, onClick = {
                            f.state = i
                            open = false
                            redraw()
                        })
                    }
                }
            }
        }
        is AnimeFilter.Sort -> {
            var open by remember { mutableStateOf(false) }
            Column {
                Row(Modifier.fillMaxWidth().clickable { open = !open }.then(pad), verticalAlignment = Alignment.CenterVertically) {
                    Text(f.name, modifier = Modifier.weight(1f))
                    Icon(if (open) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = null)
                }
                if (open) {
                    f.values.forEachIndexed { i, v ->
                        val sel = f.state?.index == i
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                f.state = AnimeFilter.Sort.Selection(i, if (sel) !(f.state?.ascending ?: false) else false)
                                redraw()
                            }.padding(horizontal = 32.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (sel) {
                                Icon(
                                    if (f.state?.ascending == true) Icons.Filled.ArrowUpward else Icons.Filled.ArrowDownward,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                )
                            } else {
                                Box(Modifier.padding(12.dp))
                            }
                            Text(v, modifier = Modifier.padding(start = 12.dp))
                        }
                    }
                }
            }
        }
        is AnimeFilter.Group<*> -> {
            var open by remember { mutableStateOf(false) }
            Column {
                Row(Modifier.fillMaxWidth().clickable { open = !open }.then(pad), verticalAlignment = Alignment.CenterVertically) {
                    Text(f.name, modifier = Modifier.weight(1f))
                    Icon(if (open) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = null)
                }
                if (open) f.state.filterIsInstance<AnimeFilter<*>>().forEach { FilterRow(it, redraw, nested = true) }
            }
        }
    }
}
