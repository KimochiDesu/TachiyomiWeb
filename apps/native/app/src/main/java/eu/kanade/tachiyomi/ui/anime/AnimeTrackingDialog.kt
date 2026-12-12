package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.AnimeTracking
import eu.kanade.tachiyomi.data.anime.AnimeTracking.Service
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.launch

/** Tachiyomi Web: a show's AniList and MyAnimeList entries: link one, set status, episodes watched and score. */
@Composable
fun AnimeTrackingDialog(anime: AnimeRec, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val changes by AnimeTracking.changes.collectAsState()
    val tracks = remember(changes) { AnimeTracking.tracks(anime.id) }
    var searching by remember { mutableStateOf<Service?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun run(block: suspend () -> Unit) {
        busy = true
        scope.launch {
            runCatching { block() }.onFailure { context.toast(it.message ?: "Something went wrong") }
            busy = false
        }
    }

    val s = searching
    if (s != null) {
        TrackSearchDialog(anime, s, onDismiss = { searching = null }) { r ->
            searching = null
            run { AnimeTracking.bind(anime, s, r) }
        }
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
        title = { Text("Tracking") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (busy) Box(Modifier.fillMaxWidth().padding(4.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                Service.entries.forEachIndexed { i, service ->
                    if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    Text(service.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    val t = tracks.find { it.service == service }
                    when {
                        !AnimeTracking.loggedIn(service) -> Text(
                            "Log in to ${service.label} under Settings → Tracking to track anime there.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        t == null -> OutlinedButton(onClick = { searching = service }, enabled = !busy) { Text("Add tracking") }
                        else -> TrackEditor(t, enabled = !busy, onChange = { n -> run { AnimeTracking.update(anime.id, n) } }, onSearch = { searching = service }) { fromList ->
                            run { AnimeTracking.remove(anime.id, t, fromList) }
                        }
                    }
                }
                Text(
                    "Finishing an episode moves the episodes watched forward on each service.",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
        },
    )
}

@Composable
private fun TrackEditor(
    t: AnimeTracking.Track,
    enabled: Boolean,
    onChange: (AnimeTracking.Track) -> Unit,
    onSearch: () -> Unit,
    onRemove: (Boolean) -> Unit,
) {
    var statusMenu by remember { mutableStateOf(false) }
    var scoreMenu by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(t.title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.clickable(enabled = enabled, onClick = onSearch))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box {
                OutlinedButton(onClick = { statusMenu = true }, enabled = enabled) { Text(t.status.label) }
                DropdownMenu(expanded = statusMenu, onDismissRequest = { statusMenu = false }) {
                    AnimeTracking.Status.entries.forEach { st ->
                        DropdownMenuItem(text = { Text(st.label) }, onClick = {
                            statusMenu = false
                            onChange(t.copy(status = st, progress = if (st == AnimeTracking.Status.COMPLETED && t.total > 0) t.total else t.progress))
                        })
                    }
                }
            }
            Box(Modifier.padding(start = 8.dp)) {
                OutlinedButton(onClick = { scoreMenu = true }, enabled = enabled) { Text(if (t.score > 0) "★ ${t.score}" else "Score") }
                DropdownMenu(expanded = scoreMenu, onDismissRequest = { scoreMenu = false }) {
                    (0..10).forEach { n ->
                        DropdownMenuItem(text = { Text(if (n == 0) "No score" else "$n") }, onClick = {
                            scoreMenu = false
                            onChange(t.copy(score = n))
                        })
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Episodes", modifier = Modifier.weight(1f))
            IconButton(onClick = { onChange(t.copy(progress = (t.progress - 1).coerceAtLeast(0))) }, enabled = enabled && t.progress > 0) {
                Icon(Icons.Outlined.Remove, contentDescription = "One less")
            }
            Text(if (t.total > 0) "${t.progress} / ${t.total}" else "${t.progress}")
            IconButton(onClick = { onChange(t.copy(progress = t.progress + 1)) }, enabled = enabled && (t.total <= 0 || t.progress < t.total)) {
                Icon(Icons.Outlined.Add, contentDescription = "One more")
            }
        }
        TextButton(onClick = { removing = true }, enabled = enabled) { Text("Remove", color = MaterialTheme.colorScheme.error) }
    }
    if (removing) {
        AlertDialog(
            onDismissRequest = { removing = false },
            title = { Text("Stop tracking?") },
            text = { Text("Unlink this show from ${t.service.label}. You can also take it off your list there.") },
            confirmButton = {
                TextButton(onClick = {
                    removing = false
                    onRemove(true)
                }) { Text("Also remove from list") }
            },
            dismissButton = {
                TextButton(onClick = {
                    removing = false
                    onRemove(false)
                }) { Text("Only unlink") }
            },
        )
    }
}

@Composable
private fun TrackSearchDialog(anime: AnimeRec, service: Service, onDismiss: () -> Unit, onPick: (AnimeTracking.Result) -> Unit) {
    var query by remember { mutableStateOf(anime.title) }
    var submitted by remember { mutableStateOf(anime.title) }
    var results by remember { mutableStateOf<List<AnimeTracking.Result>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(submitted) {
        results = null
        error = null
        runCatching { AnimeTracking.search(service, submitted) }
            .onSuccess { results = it }
            .onFailure { error = it.message ?: "Search failed" }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {},
        title = { Text("Search ${service.label}") },
        text = {
            Column {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { submitted = query }),
                    modifier = Modifier.fillMaxWidth(),
                )
                val list = results
                when {
                    error != null -> Text(error!!, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 12.dp))
                    list == null -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    list.isEmpty() -> Text("Nothing found", modifier = Modifier.padding(top = 12.dp))
                    else -> LazyColumn(Modifier.heightIn(max = 420.dp).padding(top = 8.dp)) {
                        items(list, key = { it.id }) { r ->
                            Column(Modifier.fillMaxWidth().clickable { onPick(r) }.padding(vertical = 10.dp)) {
                                Text(r.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                val info = listOfNotNull(r.info.ifBlank { null }, if (r.episodes > 0) "${r.episodes} episodes" else null).joinToString(" · ")
                                if (info.isNotEmpty()) Text(info, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        },
    )
}
