package eu.kanade.tachiyomi.ui.anime

import eu.kanade.tachiyomi.data.anime.TwNsfw
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import eu.kanade.tachiyomi.data.anime.TwSceneSearch
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ImageSearch
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/**
 * Tachiyomi Web: searches every installed anime source at once. With [migrateId], picking a result moves that show
 * there (as Tachiyomi's migrate), keeping its watched episodes and categories. With [scene], it asks for a screenshot to
 * find the anime of.
 */
class AnimeGlobalSearchScreen(private val initial: String = "", private val migrateId: String? = null, private val scene: Boolean = false) : Screen() {

    private class Row(val source: AnimeCatalogueSource) {
        var state by mutableStateOf("loading")
        var items by mutableStateOf<List<SAnime>>(emptyList())
        var error by mutableStateOf<String?>(null)
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val old = remember { migrateId?.let { AnimeLibrary.db.anime(it) } }
        var text by remember { mutableStateOf(initial.ifEmpty { old?.title.orEmpty() }) }
        var query by remember { mutableStateOf(text) }
        val rows = remember { mutableStateListOf<Row>() }
        var picked by remember { mutableStateOf<Pair<AnimeCatalogueSource, SAnime>?>(null) }
        var moving by remember { mutableStateOf(false) }

        LaunchedEffect(query) {
            rows.clear()
            if (query.isBlank()) return@LaunchedEffect
            val list = AnimeSources.entries.value.map { it.source }.filter { TwNsfw.sourceShown(it.id) }.filter { old == null || it.id != old.source }
            rows.addAll(list.map { Row(it) })
            val gate = Semaphore(4)
            rows.toList().forEach { r ->
                launch {
                    gate.withPermit {
                        runCatching { withContext(Dispatchers.IO) { r.source.getSearchAnime(1, query.trim(), runCatching { r.source.getFilterList() }.getOrDefault(AnimeFilterList())) } }
                            .onSuccess {
                                r.items = it.animes
                                r.state = "done"
                            }
                            .onFailure {
                                r.error = it.message ?: it.javaClass.simpleName
                                r.state = "error"
                            }
                    }
                }
            }
        }

        var shot by remember { mutableStateOf<Uri?>(null) }
        val pickShot = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let { uri -> shot = uri } }
        val askShot = { pickShot.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        // once, not again when you come back
        var asked by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(Unit) {
            if (scene && !asked) askShot()
            asked = true
        }
        shot?.let { uri ->
            SceneDialog(uri, onClose = { shot = null }) { title ->
                shot = null
                text = title
                query = title
            }
        }

        fun open(source: AnimeCatalogueSource, a: SAnime) {
            if (old != null) {
                picked = source to a
                return
            }
            scope.launch {
                val rec = withContext(Dispatchers.IO) { AnimeLibrary.upsert(source.id, a) }
                navigator.push(AnimeDetailsScreen(rec.id))
            }
        }

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = {
                        IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                    },
                    title = {
                        TextField(
                            value = text,
                            onValueChange = { text = it },
                            placeholder = { Text(if (old != null) "Migrate: search" else "Search all anime sources") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(onSearch = { query = text }),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = Color.Transparent,
                                unfocusedContainerColor = Color.Transparent,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    },
                    actions = {
                        if (text.isNotEmpty()) IconButton(onClick = { text = "" }) { Icon(Icons.Outlined.Close, contentDescription = "Clear") }
                        if (old == null) IconButton(onClick = askShot) { Icon(Icons.Outlined.ImageSearch, contentDescription = "Find an anime from a screenshot") }
                    },
                )
            },
        ) { padding ->
            if (query.isBlank()) {
                Empty("Search all anime sources", "Search every anime source you have installed at once. A screenshot of an episode finds its anime too.", "Find from a screenshot".takeIf { old == null }, askShot)
                return@Scaffold
            }
            if (rows.isEmpty()) {
                if (old != null) {
                    Empty("No other anime sources", "Install another anime extension under Anime → Extensions to move this show there.", null, null)
                } else {
                    Empty("No anime sources", "Install anime extensions under Anime → Extensions.", null, null)
                }
                return@Scaffold
            }
            // sources with results first, then those still searching, then empty and failed ones
            val ordered = rows.sortedBy { r -> if (r.items.isNotEmpty()) 0 else if (r.state == "loading") 1 else if (r.state == "done") 2 else 3 }
            LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                items(ordered, key = { it.source.id }) { r ->
                    Column(Modifier.padding(vertical = 6.dp)) {
                        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(r.source.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.width(8.dp))
                            when (r.state) {
                                "loading" -> CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                                "error" -> Text(r.error.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                else -> if (r.items.isEmpty()) Text("No results", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        if (r.items.isNotEmpty()) {
                            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                items(r.items.take(20), key = { it.url }) { a ->
                                    Column(Modifier.width(100.dp).clickable { open(r.source, a) }) {
                                        AnimeCover(runCatching { a.thumbnail_url }.getOrNull(), r.source.id, Modifier.fillMaxWidth())
                                        Text(a.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        val p = picked
        if (p != null && old != null) {
            AlertDialog(
                onDismissRequest = { if (!moving) picked = null },
                title = { Text("Move this anime?") },
                text = {
                    Text("“${old.title}” moves to ${p.first.name} as “${p.second.title}”. Watched episodes (matched by number) and categories come along; the old entry leaves your library.")
                },
                confirmButton = {
                    TextButton(enabled = !moving, onClick = {
                        moving = true
                        scope.launch {
                            runCatching { AnimeLibrary.migrate(old, p.first.id, p.second) }
                                .onSuccess {
                                    context.toast("Moved to ${p.first.name}")
                                    navigator.pop()
                                    navigator.replace(AnimeDetailsScreen(it.id))
                                }
                                .onFailure {
                                    context.toast(it.message ?: "Couldn't move it")
                                    moving = false
                                }
                        }
                    }) { Text(if (moving) "Moving…" else "Move") }
                },
                dismissButton = { TextButton(enabled = !moving, onClick = { picked = null }) { Text("Cancel") } },
            )
        }
    }
}

/** The anime a screenshot is from; [onSearch] looks for the one that's tapped. */
@Composable
private fun SceneDialog(uri: Uri, onClose: () -> Unit, onSearch: (String) -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Which anime is this?") },
        text = {
            Asked(uri, { TwSceneSearch.find(context, uri) }) { list ->
                if (list.isEmpty()) return@Asked Text("Nothing like it was found. A whole frame of an episode, without borders or edits, works best.")
                LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (list.first().similarity < TwSceneSearch.SURE) item { Text("Not sure about these: the picture isn't quite like any known scene.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    items(list, key = { it.id }) { x ->
                        Column(Modifier.fillMaxWidth().clickable { onSearch(x.title) }) {
                            if (x.image != null) AsyncImage(x.image, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f))
                            Text(x.title, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 4.dp))
                            Text(
                                listOfNotNull(x.episode.takeIf { it.isNotEmpty() }?.let { "Episode $it" }, "at ${AnimeLibrary.formatSeconds(x.at)}", "${(x.similarity * 100).toInt()}% alike").joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
    )
}
