package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.data.anime.AnimeIds
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Tachiyomi Web: what people on your server shared with you, and watch parties you're invited to. */
class SocialScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        var loaded by remember { mutableStateOf(false) }
        var busy by remember { mutableStateOf<String?>(null) }
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        LaunchedEffect(Unit) {
            TwSocial.load()
            loaded = true
        }
        // what's on screen counts as seen
        LaunchedEffect(s.shares.count { !it.seen }) {
            if (s.shares.any { !it.seen }) {
                delay(800)
                TwSocial.markSeen()
            }
        }

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Social") },
                )
            },
        ) { padding ->
            when {
                !TwSocial.enabled -> Empty("Not signed in", "Sign in to your Tachiyomi Web account (More) to share with people on your server.", null, null)
                !loaded -> Unit
                !s.available -> Empty("Social isn't available", "Sharing needs accounts on your Tachiyomi Web server.", null, null)
                s.shares.isEmpty() && s.invites.isEmpty() -> Empty("Nothing yet", "When someone on your server shares a series or an anime with you, it shows up here.", null, null)
                else -> LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                    if (s.invites.isNotEmpty()) item { Header("Watch parties") }
                    items(s.invites, key = { "p" + it.id }) { p ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Cover(p.series)
                            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                Text(p.series.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "${TwSocial.name(p.host)} invited you · ${p.episode.name.ifBlank { "Episode" }} · ${p.members.size} watching",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Button(enabled = busy == null, onClick = {
                                busy = p.id
                                scope.launch {
                                    runCatching {
                                        val ep = TwSocial.partyEpisode(p)
                                        TwSocial.joinParty(p.id)
                                        context.startActivity(AnimePlayerActivity.intent(context, ep.id).putExtra(AnimePlayerActivity.EXTRA_PARTY, p.id))
                                    }.onFailure { context.toast(it.message ?: "Couldn't join") }
                                    busy = null
                                }
                            }) { Text(if (busy == p.id) "Joining…" else "Join") }
                            IconButton(onClick = { TwSocial.dismissInvite(p.id) }) { Icon(Icons.Outlined.Close, contentDescription = "Not now") }
                        }
                    }
                    if (s.shares.isNotEmpty()) item { Header("For you") }
                    items(s.shares, key = { "s" + it.id }) { sh ->
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                scope.launch {
                                    runCatching {
                                        if (sh.series.kind == "anime") {
                                            val rec = withContext(Dispatchers.IO) {
                                                AnimeLibrary.upsert(
                                                    sh.series.sourceId.toLong(),
                                                    SAnime.create().apply {
                                                        url = sh.series.url
                                                        title = sh.series.title
                                                        thumbnail_url = AnimeIds.unwrapCover(sh.series.thumbnailUrl)
                                                        author = sh.series.author
                                                    },
                                                )
                                            }
                                            navigator.push(AnimeDetailsScreen(rec.id))
                                        } else {
                                            // manga: find it in your manga sources
                                            navigator.push(eu.kanade.tachiyomi.ui.browse.source.globalsearch.GlobalSearchScreen(sh.series.title))
                                        }
                                    }.onFailure { context.toast(it.message ?: "Couldn't open it") }
                                }
                            }.padding(horizontal = 16.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Cover(sh.series)
                            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                Text(sh.series.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = if (sh.seen) FontWeight.Normal else FontWeight.SemiBold)
                                Text(
                                    listOfNotNull(
                                        "From ${TwSocial.name(sh.from)}",
                                        if (sh.series.kind == "anime") "Anime" else null,
                                        sh.series.sourceName,
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (sh.note.isNotBlank()) Text("“${sh.note}”", style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                            IconButton(onClick = { scope.launch { TwSocial.dismiss(sh.id) } }) { Icon(Icons.Outlined.Close, contentDescription = "Remove") }
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun Header(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 16.dp, top = 12.dp, bottom = 4.dp))
    }

    @Composable
    private fun Cover(series: TwSocial.Series) {
        val sourceId = series.sourceId.toLongOrNull() ?: 0L
        if (series.kind == "anime") {
            AnimeCover(series.thumbnailUrl, sourceId, Modifier.width(48.dp))
        } else {
            Spacer(Modifier.width(48.dp))
        }
    }
}

/** Pick people on the server: to share a show with, or to invite to a watch party. */
@Composable
fun SocialPeopleDialog(title: String, action: String, withNote: Boolean, onDismiss: () -> Unit, onSend: suspend (List<String>, String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by TwSocial.state.collectAsState()
    var chosen by remember { mutableStateOf(setOf<String>()) }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { TwSocial.load() }
    val others = s.people.filter { it.id != s.me }.sortedWith(compareBy({ !it.online }, { it.name.lowercase() }))
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column {
                when {
                    !TwSocial.enabled -> Text("Sign in to your Tachiyomi Web account (More) first.")
                    !s.available -> Text("Sharing needs accounts on your Tachiyomi Web server.")
                    others.isEmpty() -> Text("You're the only account on this server.")
                    else -> LazyColumn(Modifier.heightIn(max = 360.dp)) {
                        items(others, key = { it.id }) { p ->
                            Row(
                                Modifier.fillMaxWidth().clickable { chosen = if (p.id in chosen) chosen - p.id else chosen + p.id },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = p.id in chosen, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                                Column {
                                    Text(p.name)
                                    Text(
                                        if (p.online) "Online" else "Offline",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (p.online) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
                if (withNote && others.isNotEmpty()) {
                    OutlinedTextField(note, { note = it.take(500) }, placeholder = { Text("Add a note (optional)") }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                }
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy && chosen.isNotEmpty(), onClick = {
                busy = true
                scope.launch {
                    runCatching { onSend(chosen.toList(), note) }
                        .onSuccess { onDismiss() }
                        .onFailure {
                            context.toast(it.message ?: "Couldn't send")
                            busy = false
                        }
                }
            }) { Text(action) }
        },
    )
}
