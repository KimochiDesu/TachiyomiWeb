package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeDownloads
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSettings
import eu.kanade.tachiyomi.data.anime.AnimeUpdateJob
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun size(bytes: Long): String = when {
    bytes >= 1L shl 30 -> "%.1f GB".format(bytes / (1L shl 30).toDouble())
    bytes >= 1L shl 20 -> "%.0f MB".format(bytes / (1L shl 20).toDouble())
    else -> "${bytes / 1024} KB"
}

/** Tachiyomi Web: the anime download queue (pause, reorder, cancel) and what's downloaded, with the space it takes. */
class AnimeDownloadsScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        LaunchedEffect(Unit) { AnimeDownloads.start() }
        val items by AnimeDownloads.items.collectAsState()
        var used by remember { mutableLongStateOf(0L) }
        LaunchedEffect(items.count { it.state is AnimeDownloads.State.Done }, items.size) {
            used = withContext(Dispatchers.IO) { AnimeDownloads.bytesUsed() }
        }
        val queue = items.filter { it.state !is AnimeDownloads.State.Done }
        val done = items.filter { it.state is AnimeDownloads.State.Done }

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Anime downloads") },
                    actions = {
                        if (queue.any { it.state !is AnimeDownloads.State.Paused }) {
                            IconButton(onClick = { AnimeDownloads.pauseAll() }) { Icon(Icons.Outlined.Pause, contentDescription = "Pause all") }
                        }
                        if (queue.any { it.state is AnimeDownloads.State.Paused }) {
                            IconButton(onClick = { AnimeDownloads.resumeAll() }) { Icon(Icons.Outlined.PlayArrow, contentDescription = "Resume all") }
                        }
                        if (queue.isNotEmpty()) {
                            IconButton(onClick = { AnimeDownloads.delete(queue.map { it.episodeId }) }) { Icon(Icons.Outlined.Close, contentDescription = "Cancel all") }
                        }
                    },
                )
            },
        ) { padding ->
            LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
                item {
                    Text(
                        "Downloads use ${size(used)} on this phone",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
                if (items.isEmpty()) {
                    item { Text("Nothing downloaded yet. Download episodes from a show's page.", modifier = Modifier.padding(horizontal = 16.dp)) }
                }
                if (queue.isNotEmpty()) item { Header("Queue (${queue.size})") }
                items(queue, key = { "q" + it.episodeId }) { d ->
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(d.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                            val s = d.state
                            Text(
                                when (s) {
                                    is AnimeDownloads.State.Downloading -> "Downloading · ${s.percent.toInt()}% · ${size(d.bytes)}"
                                    AnimeDownloads.State.Paused -> "Paused" + if (d.bytes > 0) " · ${size(d.bytes)}" else ""
                                    is AnimeDownloads.State.Failed -> "Failed"
                                    else -> "Waiting"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (s is AnimeDownloads.State.Failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (s is AnimeDownloads.State.Downloading) {
                                LinearProgressIndicator(progress = { s.percent / 100f }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
                            }
                        }
                        IconButton(onClick = { AnimeDownloads.move(d.episodeId, -1) }) { Icon(Icons.Filled.ArrowUpward, contentDescription = "Move up") }
                        IconButton(onClick = { AnimeDownloads.move(d.episodeId, 1) }) { Icon(Icons.Filled.ArrowDownward, contentDescription = "Move down") }
                        when (d.state) {
                            AnimeDownloads.State.Paused -> IconButton(onClick = { AnimeDownloads.resume(d.episodeId) }) { Icon(Icons.Outlined.PlayArrow, contentDescription = "Resume") }
                            is AnimeDownloads.State.Failed -> IconButton(onClick = {
                                val ep = AnimeLibrary.db.episode(d.episodeId)
                                val a = AnimeLibrary.db.anime(d.animeId)
                                if (ep != null && a != null) {
                                    AnimeDownloads.delete(listOf(d.episodeId))
                                    AnimeDownloads.enqueue(a, listOf(ep))
                                }
                            }) { Icon(Icons.Outlined.Refresh, contentDescription = "Retry") }
                            else -> IconButton(onClick = { AnimeDownloads.pause(d.episodeId) }) { Icon(Icons.Outlined.Pause, contentDescription = "Pause") }
                        }
                        IconButton(onClick = { AnimeDownloads.delete(listOf(d.episodeId)) }) { Icon(Icons.Outlined.Close, contentDescription = "Cancel") }
                    }
                }
                if (done.isNotEmpty()) item { Header("Downloaded (${done.size})") }
                items(done, key = { "d" + it.episodeId }) { d ->
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(d.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                            Text(size(d.bytes), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        IconButton(onClick = { AnimeDownloads.delete(listOf(d.episodeId)) }) { Icon(Icons.Outlined.Delete, contentDescription = "Delete") }
                    }
                }
            }
        }
    }

    @Composable
    private fun Header(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 16.dp, top = 12.dp, bottom = 4.dp))
    }
}

/** Tachiyomi Web: the anime section's settings: background checks, downloading by itself, deleting after watching. */
class AnimeSettingsScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        var hours by remember { mutableStateOf(AnimeSettings.updateHours) }
        var updateWifi by remember { mutableStateOf(AnimeSettings.updateWifiOnly) }
        var autoCats by remember { mutableStateOf(AnimeSettings.autoDownloadCategories) }
        var autoWifi by remember { mutableStateOf(AnimeSettings.autoDownloadWifiOnly) }
        var deleteWatched by remember { mutableStateOf(AnimeSettings.deleteAfterWatching) }
        var pickInterval by remember { mutableStateOf(false) }
        var pickCats by remember { mutableStateOf(false) }
        val categories = remember { AnimeLibrary.db.categories() }
        fun catName(id: Long) = if (id == 0L) "Default" else categories.find { it.id == id }?.name

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Anime settings") },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).verticalScroll(rememberScrollState())) {
                Section("New episodes")
                Pref("Check for new episodes", if (hours <= 0) "Off" else "Every $hours hours, with a notification") { pickInterval = true }
                Toggle("Only on Wi-Fi", "Check only on an unmetered network", updateWifi, enabled = hours > 0) {
                    updateWifi = it
                    AnimeSettings.updateWifiOnly = it
                    AnimeUpdateJob.setup(context)
                }
                HorizontalDivider()
                Section("Downloads")
                Pref("Download new episodes", if (autoCats.isEmpty()) "Off" else "From " + autoCats.mapNotNull(::catName).joinToString(", ")) { pickCats = true }
                Toggle("Only on Wi-Fi", "Download new episodes only on an unmetered network", autoWifi, enabled = autoCats.isNotEmpty()) {
                    autoWifi = it
                    AnimeSettings.autoDownloadWifiOnly = it
                }
                Toggle("Delete after watching", "Remove an episode's download once you've watched it", deleteWatched) {
                    deleteWatched = it
                    AnimeSettings.deleteAfterWatching = it
                }
                Pref("Download queue and storage", "See, pause, reorder or cancel downloads") { navigator.push(AnimeDownloadsScreen()) }
            }
        }

        if (pickInterval) {
            AlertDialog(
                onDismissRequest = { pickInterval = false },
                confirmButton = { TextButton(onClick = { pickInterval = false }) { Text("Close") } },
                title = { Text("Check for new episodes") },
                text = {
                    Column {
                        listOf(0, 6, 12, 24, 48, 168).forEach { h ->
                            Row(
                                Modifier.fillMaxWidth().clickable {
                                    hours = h
                                    AnimeSettings.updateHours = h
                                    AnimeUpdateJob.setup(context)
                                    pickInterval = false
                                },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                RadioButton(selected = hours == h, onClick = null)
                                Text(
                                    when (h) {
                                        0 -> "Off"
                                        24 -> "Daily"
                                        48 -> "Every 2 days"
                                        168 -> "Weekly"
                                        else -> "Every $h hours"
                                    },
                                    modifier = Modifier.padding(12.dp),
                                )
                            }
                        }
                    }
                },
            )
        }
        if (pickCats) {
            var chosen by remember { mutableStateOf(autoCats) }
            AlertDialog(
                onDismissRequest = { pickCats = false },
                title = { Text("Download new episodes from") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(0.dp)) {
                        (listOf(0L) + categories.map { it.id }).forEach { id ->
                            Row(
                                Modifier.fillMaxWidth().clickable { chosen = if (id in chosen) chosen - id else chosen + id },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = id in chosen, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                                Text(catName(id).orEmpty())
                            }
                        }
                    }
                },
                dismissButton = { TextButton(onClick = { pickCats = false }) { Text("Cancel") } },
                confirmButton = {
                    TextButton(onClick = {
                        autoCats = chosen
                        AnimeSettings.autoDownloadCategories = chosen
                        pickCats = false
                    }) { Text("OK") }
                },
            )
        }
    }

    @Composable
    private fun Section(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp))
    }

    @Composable
    private fun Pref(title: String, sub: String, onClick: () -> Unit) {
        Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }

    @Composable
    private fun Toggle(title: String, sub: String, value: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
        Row(
            Modifier.fillMaxWidth().clickable(enabled = enabled) { onChange(!value) }.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outline)
                Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Switch(checked = value, onCheckedChange = onChange, enabled = enabled)
        }
    }
}
