package eu.kanade.tachiyomi.ui.anime

import eu.kanade.tachiyomi.data.anime.TwNsfw
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.Navigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.data.anime.AnimeIds
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

// Tachiyomi Web: group chats, the scoreboard, favorites on a profile and the admins' announcement, as on the website.

private const val NAME_MAX = 60

@Composable
private fun PeopleList(people: List<TwSocial.Person>, chosen: Set<String>, onChange: (Set<String>) -> Unit) {
    LazyColumn(Modifier.heightIn(max = 340.dp)) {
        items(people, key = { it.id }) { p ->
            Row(
                Modifier.fillMaxWidth().clickable { onChange(if (p.id in chosen) chosen - p.id else chosen + p.id) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Checkbox(checked = p.id in chosen, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                PersonPicture(p, 32.dp, open = false)
                Text(p.name, Modifier.padding(start = 10.dp))
            }
        }
    }
}

@Composable
internal fun NewGroupDialog(onDismiss: () -> Unit, onMade: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by TwSocial.state.collectAsState()
    var name by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("New group") },
        text = {
            Column {
                OutlinedTextField(name, { name = it.take(NAME_MAX) }, label = { Text("Name of the group") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp))
                PeopleList(s.people.filter { it.id != s.me }.sortedBy { it.name.lowercase() }, chosen) { chosen = it }
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy && name.isNotBlank() && chosen.isNotEmpty(), onClick = {
                busy = true
                scope.launch {
                    runCatching { TwSocial.makeGroup(name.trim(), chosen.toList()) }
                        .onSuccess {
                            onDismiss()
                            onMade(it)
                        }
                        .onFailure { context.toast(it.message ?: "Couldn't make it") }
                    busy = false
                }
            }) { Text("Create") }
        },
    )
}

/** Who's in a group: anyone in it adds people and leaves; its owner renames it and removes people. */
@Composable
internal fun GroupDialog(group: TwSocial.Group, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by TwSocial.state.collectAsState()
    var name by remember { mutableStateOf(group.name) }
    var adding by remember { mutableStateOf<Set<String>?>(null) }
    // who to remove (yourself: leave)
    var asking by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val owner = group.owner == s.me
    fun run(work: suspend () -> Unit, then: () -> Unit = {}) {
        if (busy) return
        busy = true
        scope.launch {
            runCatching { work() }.onSuccess { then() }.onFailure { context.toast(it.message ?: "Couldn't change the group") }
            busy = false
        }
    }
    val out = asking
    val add = adding
    if (out != null) {
        val leaving = out == s.me
        AlertDialog(
            onDismissRequest = { asking = null },
            title = { Text(if (leaving) "Leave ${group.name}?" else "Remove ${TwSocial.name(out)}?") },
            text = {
                Text(
                    when {
                        !leaving -> "They no longer see this group or its messages."
                        group.members.size == 1 -> "You're the last one in it: the group and its messages are deleted."
                        else -> "You stop getting its messages. Someone in it can add you again."
                    },
                )
            },
            dismissButton = { TextButton(onClick = { asking = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    run({ TwSocial.changeGroup(group.id, remove = listOf(out)) }) { if (leaving) onDismiss() else asking = null }
                }) { Text(if (leaving) "Leave" else "Remove") }
            },
        )
    } else if (add != null) {
        AlertDialog(
            onDismissRequest = { adding = null },
            title = { Text("Add people") },
            text = {
                Column {
                    Text("They also see what was written before.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    PeopleList(s.people.filter { it.id !in group.members }.sortedBy { it.name.lowercase() }, add) { adding = it }
                }
            },
            dismissButton = { TextButton(onClick = { adding = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = !busy && add.isNotEmpty(), onClick = { run({ TwSocial.changeGroup(group.id, add = add.toList()) }) { adding = null } }) { Text("Add") }
            },
        )
    } else {
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text(if (owner) "Group" else group.name) },
            text = {
                Column {
                    if (owner) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(name, { name = it.take(NAME_MAX) }, label = { Text("Name of the group") }, singleLine = true, modifier = Modifier.weight(1f))
                            TextButton(
                                enabled = !busy && name.isNotBlank() && name.trim() != group.name,
                                onClick = { run({ TwSocial.changeGroup(group.id, name = name.trim()) }) { context.toast("Group renamed") } },
                            ) { Text("Rename") }
                        }
                    }
                    LazyColumn(Modifier.heightIn(max = 340.dp)) {
                        if (s.people.any { it.id !in group.members }) {
                            item(key = "add") {
                                Row(Modifier.fillMaxWidth().clickable { adding = emptySet() }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.PersonAdd, contentDescription = null, modifier = Modifier.padding(horizontal = 8.dp))
                                    Text("Add people", Modifier.padding(start = 10.dp))
                                }
                            }
                        }
                        items(group.members, key = { it }) { id ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                PersonPicture(TwSocial.person(id), open = false)
                                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                    Text(if (id == s.me) "You" else TwSocial.name(id))
                                    Text(
                                        if (id == group.owner) "Runs the group" else TwSocial.lastSeenText(TwSocial.person(id)),
                                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (owner && id != s.me) {
                                    IconButton(onClick = { asking = id }) { Icon(Icons.Outlined.PersonRemove, contentDescription = "Remove ${TwSocial.name(id)}") }
                                }
                            }
                        }
                    }
                }
            },
            dismissButton = { TextButton(onClick = { asking = s.me }) { Text("Leave") } },
            confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
        )
    }
}

/** Guess the cover: who guessed the most. */
@Composable
internal fun ScoresDialog(onDismiss: () -> Unit) {
    val s by TwSocial.state.collectAsState()
    var error by remember { mutableStateOf<String?>(null) }
    val scores by produceState<List<Pair<String, Int>>?>(null) {
        runCatching { TwSocial.scores() }.onSuccess { value = it }.onFailure { error = it.message ?: "Couldn't load the scores" }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Guess the cover") },
        text = {
            val list = scores
            when {
                error != null -> Text(error!!)
                list == null -> Text("Loading…")
                list.isEmpty() -> Text("Nobody has guessed a cover yet. Start a game from the + in a chat.")
                else -> LazyColumn(Modifier.heightIn(max = 400.dp)) {
                    itemsIndexed(list, key = { _, x -> x.first }) { _, (id, wins) ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            // the same number of covers is the same place
                            Text("${list.indexOfFirst { it.second == wins } + 1}", Modifier.padding(end = 12.dp), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                            PersonPicture(TwSocial.person(id), 32.dp, open = false)
                            Text(if (id == s.me) "You" else TwSocial.name(id), Modifier.weight(1f).padding(horizontal = 12.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(if (wins == 1) "1 cover" else "$wins covers", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

/** A shared series' cover: an anime's, or a manga's as the library loads it (or through your server without its source). */
@Composable
internal fun SeriesCover(series: TwSocial.Series, modifier: Modifier) {
    val sourceId = series.sourceId.toLongOrNull() ?: 0L
    if (series.kind == "anime") {
        AnimeCover(series.thumbnailUrl, sourceId, modifier)
    } else {
        Box(modifier.aspectRatio(2f / 3f).clip(RoundedCornerShape(8)).background(MaterialTheme.colorScheme.surfaceVariant)) {
            if (series.kind == "book") {
                Icon(Icons.AutoMirrored.Outlined.MenuBook, contentDescription = null, Modifier.align(Alignment.Center))
            }
            if (!series.thumbnailUrl.isNullOrBlank()) {
                coil3.compose.AsyncImage(
                    model = tachiyomi.domain.manga.model.MangaCover(0L, sourceId, false, series.thumbnailUrl, 0L),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
    }
}

/** Opens a series someone shared: from its source, as on the website; else a manga is searched for by its title. */
internal suspend fun openSeries(navigator: Navigator, context: Context, series: TwSocial.Series) {
    if (series.kind == "book") {
        val here = eu.kanade.tachiyomi.data.novel.TwBooks.local(series.title)
        if (here != null) navigator.push(eu.kanade.tachiyomi.ui.manga.MangaScreen(here)) else context.toast("This book isn't in your library on this phone")
        return
    }
    if (series.kind == "anime") {
        val rec = withContext(Dispatchers.IO) {
            AnimeLibrary.upsert(
                series.sourceId.toLong(),
                SAnime.create().apply {
                    url = series.url
                    title = series.title
                    thumbnail_url = AnimeIds.unwrapCover(series.thumbnailUrl)
                    author = series.author
                },
            )
        }
        navigator.push(AnimeDetailsScreen(rec.id))
        return
    }
    val id = TwSocial.localManga(series)
    if (id != null) {
        navigator.push(eu.kanade.tachiyomi.ui.manga.MangaScreen(id))
    } else {
        context.toast("Its extension isn't installed on this phone: searching for it")
        navigator.push(eu.kanade.tachiyomi.ui.browse.source.globalsearch.GlobalSearchScreen(series.title))
    }
}

private const val FAVORITES = 6
private val TwSocial.Series.key get() = "$kind:$sourceId:$url"

/** Up to six covers on a profile; on your own, a way to choose them. */
@Composable
internal fun FavoritesRow(id: String, mine: Boolean) {
    val navigator = LocalNavigator.currentOrThrow
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var list by remember(id) { mutableStateOf<List<TwSocial.Series>?>(null) }
    var choosing by remember { mutableStateOf(false) }
    LaunchedEffect(id) { list = TwSocial.favorites(id) }
    val shown = list ?: return
    if (shown.isEmpty() && !mine) return
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Favorites", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            if (mine) TextButton(onClick = { choosing = true }) { Text(if (shown.isEmpty()) "Choose" else "Change") }
        }
        if (shown.isEmpty()) {
            Text("Show up to $FAVORITES series on your profile.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        shown.chunked(3).forEach { row ->
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { s ->
                    SeriesCover(
                        s,
                        Modifier.weight(1f).semantics { contentDescription = s.title }.clickable {
                            SocialUi.profile = null
                            scope.launch { runCatching { openSeries(navigator, context, s) }.onFailure { context.toast(it.message ?: "Couldn't open it") } }
                        },
                    )
                }
                repeat(3 - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
    if (choosing) ChooseFavorites(shown, onDismiss = { choosing = false }) { list = it }
}

@Composable
private fun ChooseFavorites(now: List<TwSocial.Series>, onDismiss: () -> Unit, onSaved: (List<TwSocial.Series>) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var chosen by remember { mutableStateOf(now) }
    var query by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val library by produceState<List<TwSocial.Series>?>(null) {
        value = withContext(Dispatchers.IO) {
            // files on this phone can't be opened by others
            val shown = TwNsfw.now()
            val manga = Injekt.get<tachiyomi.domain.manga.interactor.GetFavorites>().await().filter { it.source != 0L && shown.manga(it.id, it.source) }.map { TwSocial.seriesOf(it) }
            (manga + AnimeLibrary.shownLibrary().map { TwSocial.seriesOf(it) }).distinctBy { it.key }.sortedBy { it.title.lowercase() }
        }
    }
    val found = library.orEmpty().filter { it.title.contains(query.trim(), ignoreCase = true) }
    val keys = chosen.map { it.key }
    val shown = if (query.isNotBlank()) found else chosen + found.filter { it.key !in keys }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Favorites (${chosen.size} of $FAVORITES)") },
        text = {
            Column {
                Text("Everyone on this server sees them, in the order you tap them.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(query, { query = it }, placeholder = { Text("Search your library") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
                LazyVerticalGrid(
                    GridCells.Fixed(3), Modifier.heightIn(max = 360.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(shown, key = { it.key }) { s ->
                        val at = keys.indexOf(s.key)
                        Column(
                            Modifier.clickable(onClickLabel = if (at >= 0) "Take away" else "Choose") {
                                when {
                                    at >= 0 -> chosen = chosen.filter { it.key != s.key }
                                    chosen.size >= FAVORITES -> context.toast("At most $FAVORITES: take one away first")
                                    else -> chosen = chosen + s
                                }
                            },
                        ) {
                            Box {
                                SeriesCover(s, Modifier.fillMaxWidth())
                                if (at >= 0) {
                                    Box(
                                        Modifier.padding(6.dp).size(26.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary),
                                        contentAlignment = Alignment.Center,
                                    ) { Text("${at + 1}", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelMedium) }
                                }
                            }
                            Text(s.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                if (library != null && shown.isEmpty()) Text("Nothing found", Modifier.padding(vertical = 12.dp))
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                busy = true
                scope.launch {
                    runCatching { TwSocial.setFavorites(chosen) }
                        .onSuccess {
                            onSaved(it)
                            onDismiss()
                        }
                        .onFailure { context.toast(it.message ?: "Couldn't save them") }
                    busy = false
                }
            }) { Text("Save") }
        },
    )
}

/** What the admins have to say to everyone, over the bottom bar until it's closed. */
@Composable
fun AnnouncementBar() {
    val s by TwSocial.state.collectAsState()
    val a = s.announcement ?: return
    Surface(color = MaterialTheme.colorScheme.tertiaryContainer, contentColor = MaterialTheme.colorScheme.onTertiaryContainer, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Campaign, contentDescription = null)
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Text(a.text, maxLines = 6, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                Text(TwSocial.name(a.by), style = MaterialTheme.typography.labelSmall)
            }
            IconButton(onClick = { TwSocial.closeAnnouncement(a.id) }) { Icon(Icons.Outlined.Close, contentDescription = "Close the announcement") }
        }
    }
}
