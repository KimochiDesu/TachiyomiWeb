package eu.kanade.tachiyomi.ui.anime

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.kanade.tachiyomi.data.anime.AnimeDb
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

// Tachiyomi Web: more in chat, as on the website: planned watch parties, guess the cover, pinned messages, search in a
// conversation; and the badges on a profile.

private fun whenText(at: Long) = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(at))

/** A planned watch party: when, who's coming, your answer and, when it's time, starting it. */
@Composable
internal fun PlanView(m: TwSocial.Message, plan: TwSocial.Plan, with: String) {
    val s by TwSocial.state.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(20_000)
            value = System.currentTimeMillis()
        }
    }
    val mine = plan.going[s.me]
    val coming = plan.going.filterValues { it }.keys
    val not = plan.going.size - coming.size
    val over = now > plan.time + 3 * 3600_000L
    fun run(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            runCatching { work() }.onFailure { context.toast(it.message ?: "Couldn't do that") }
            busy = false
        }
    }
    Column(Modifier.width(270.dp).padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AnimeCover(plan.series.thumbnailUrl, plan.series.sourceId.toLongOrNull() ?: 0L, Modifier.width(44.dp))
            Column(Modifier.padding(start = 10.dp)) {
                Text(plan.series.title, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(whenText(plan.time), style = MaterialTheme.typography.bodySmall)
                if (over) Text("This one is over", style = MaterialTheme.typography.labelSmall)
            }
        }
        if (coming.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                coming.take(6).forEach { PersonPicture(TwSocial.person(it), 24.dp) }
                Text("${coming.size} going${if (not > 0) " · $not can't" else ""}", style = MaterialTheme.typography.labelSmall)
            }
        }
        if (!over) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((yes, label) in listOf(true to "Going", false to "Can't")) {
                    FilterChip(selected = mine == yes, enabled = !busy, onClick = { run { TwSocial.answerPlan(with, m.id, if (mine == yes) null else yes) } }, label = { Text(label) }, leadingIcon = if (mine == yes) { { Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(18.dp)) } } else null)
                }
            }
            if (now > plan.time - 10 * 60_000L) {
                TextButton(enabled = !busy, onClick = {
                    run {
                        val ep = TwSocial.planEpisode(plan)
                        context.startActivity(AnimePlayerActivity.intent(context, ep.id).putExtra(AnimePlayerActivity.EXTRA_INVITE, (coming - s.me).toTypedArray()))
                    }
                }) { Text("Start watching") }
            }
        }
    }
}

/** Plans a watch party: an anime from your library, a day and a time. */
@Composable
internal fun NewPlanDialog(with: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val library by produceState<List<eu.kanade.tachiyomi.data.anime.AnimeRec>?>(null) {
        value = withContext(Dispatchers.IO) { AnimeDb.get(context).library().sortedBy { it.title.lowercase() } }
    }
    var chosen by remember { mutableStateOf<String?>(null) }
    // the next full hour, an hour from now at the most
    var time by remember { mutableLongStateOf((System.currentTimeMillis() / 3600_000L + 1) * 3600_000L) }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun change(block: Calendar.() -> Unit) {
        time = Calendar.getInstance().apply { timeInMillis = time }.apply(block).timeInMillis
    }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Plan a watch party") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (library?.isEmpty() == true) {
                    Text("Add an anime to your library first: that's what you can plan to watch.")
                } else {
                    LazyColumn(Modifier.heightIn(max = 220.dp)) {
                        items(library.orEmpty(), key = { it.id }) { a ->
                            Row(Modifier.fillMaxWidth().clickable { chosen = a.id }, verticalAlignment = Alignment.CenterVertically) {
                                RadioButton(selected = chosen == a.id, onClick = null, modifier = Modifier.padding(12.dp))
                                Text(a.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    Row {
                        val at = Calendar.getInstance().apply { timeInMillis = time }
                        TextButton(onClick = {
                            DatePickerDialog(context, { _, y, mo, d -> change { set(y, mo, d) } }, at.get(Calendar.YEAR), at.get(Calendar.MONTH), at.get(Calendar.DAY_OF_MONTH)).show()
                        }) { Text(DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(time))) }
                        TextButton(onClick = {
                            TimePickerDialog(context, { _, h, min -> change { set(Calendar.HOUR_OF_DAY, h); set(Calendar.MINUTE, min) } }, at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE), android.text.format.DateFormat.is24HourFormat(context)).show()
                        }) { Text(DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(time))) }
                    }
                    OutlinedTextField(note, { note = it.take(200) }, label = { Text("Note (optional)") }, modifier = Modifier.fillMaxWidth())
                    Text("Those going are reminded before it starts.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy && chosen != null, onClick = {
                val a = library?.find { it.id == chosen } ?: return@TextButton
                busy = true
                scope.launch {
                    runCatching { TwSocial.planParty(with, a, time, note.trim()) }
                        .onSuccess { onDismiss() }
                        .onFailure { context.toast(it.message ?: "Couldn't plan it") }
                    busy = false
                }
            }) { Text("Plan") }
        },
    )
}

/** how many pixels wide the cover is at each step: fewer is more blurred (a real blur needs Android 12) */
private val GAME_WIDTHS = listOf(6, 10, 18, 36)

/** Guess the cover: the first message with its title wins. */
@Composable
internal fun GameView(g: TwSocial.CoverGame) {
    val s by TwSocial.state.collectAsState()
    Column(Modifier.width(200.dp).padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SocialImage(
            g.image,
            Modifier.fillMaxWidth().heightIn(min = 120.dp).clip(RoundedCornerShape(10.dp)),
            contentScale = ContentScale.FillWidth,
            pixels = if (g.done) null else GAME_WIDTHS.getOrElse(g.step) { GAME_WIDTHS.last() },
        )
        if (g.done) {
            Text(g.title.orEmpty(), fontWeight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (g.winner != null) Icon(Icons.Outlined.EmojiEvents, contentDescription = null, modifier = Modifier.padding(end = 4.dp).size(18.dp))
                Text(g.winner?.let { "${if (it == s.me) "You" else TwSocial.name(it)} got it" } ?: "Nobody got it", style = MaterialTheme.typography.labelMedium)
            }
        } else if (g.hint != null) {
            Text(g.hint, fontFamily = FontFamily.Monospace, letterSpacing = 1.sp)
        } else {
            Text("It gets clearer with time", style = MaterialTheme.typography.labelMedium)
        }
    }
}

/** Finds a message of this conversation, or lists the [pinned] ones; tapping one goes there. */
@Composable
internal fun MessagesDialog(with: String, messages: List<TwSocial.Message>, pinned: Boolean, onJump: (String) -> Unit, onDismiss: () -> Unit) {
    val s by TwSocial.state.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    // 1: links, 2: pictures
    var only by remember { mutableStateOf(0) }
    fun who(id: String) = if (id == s.me) "You" else TwSocial.name(id)
    val words = query.lowercase().split(' ').filter { it.isNotBlank() }
    val found = messages.filter { m ->
        if (pinned) return@filter m.pinnedAt > 0
        if (only == 1 && !m.text.contains(Regex("https?://", RegexOption.IGNORE_CASE))) return@filter false
        if (only == 2 && m.image == null) return@filter false
        val text = (listOf(m.text, who(m.from), m.plan?.series?.title.orEmpty()) + m.poll?.options.orEmpty().map { it.text }).joinToString(" ").lowercase()
        (words.isNotEmpty() || only > 0) && words.all { it in text }
    }.asReversed().take(100)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (pinned) "Pinned messages" else "Search this chat") },
        text = {
            Column {
                if (!pinned) {
                    OutlinedTextField(query, { query = it }, placeholder = { Text("Words or a name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Links" to 1, "Pictures" to 2).forEach { (label, i) -> FilterChip(selected = only == i, onClick = { only = if (only == i) 0 else i }, label = { Text(label) }) }
                    }
                }
                if (found.isEmpty() && (pinned || words.isNotEmpty() || only > 0)) Text(if (pinned) "Nothing is pinned." else "Nothing found.", Modifier.padding(vertical = 12.dp))
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(found, key = { it.id }) { m ->
                        Row(Modifier.fillMaxWidth().clickable { onJump(m.id) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            m.image?.let { SocialImage(it, Modifier.padding(end = 10.dp).size(44.dp).clip(RoundedCornerShape(8.dp)), ContentScale.Crop) }
                            Column(Modifier.weight(1f)) {
                                Text("${who(m.from)} · ${whenText(m.at)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text(m.preview, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                            if (pinned) {
                                IconButton(onClick = {
                                    scope.launch { runCatching { TwSocial.pin(with, m.id, false) }.onFailure { context.toast(it.message ?: "Couldn't unpin it") } }
                                }) { Icon(Icons.Outlined.PushPin, contentDescription = "Unpin", tint = MaterialTheme.colorScheme.primary) }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

/** The newest pinned message, on top of the conversation; opens them all. */
@Composable
internal fun PinnedBar(messages: List<TwSocial.Message>, onOpen: () -> Unit) {
    val pins = messages.filter { it.pinnedAt > 0 }
    val last = pins.maxByOrNull { it.pinnedAt } ?: return
    Row(Modifier.fillMaxWidth().clickable(onClickLabel = "Pinned messages", onClick = onOpen).padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.PushPin, contentDescription = "Pinned", modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
        Text(last.preview, Modifier.weight(1f).padding(horizontal = 10.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
        if (pins.size > 1) Text("${pins.size} pinned", style = MaterialTheme.typography.labelSmall)
    }
}

/** The badges someone earned; on your own profile the others too, with how far you are. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BadgeList(id: String, mine: Boolean) {
    val all by produceState(emptyList<TwSocial.Badge>(), id) { value = TwSocial.badges(id) }
    FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        all.filter { mine || it.level > 0 }.forEach { b ->
            Column(
                Modifier.width(80.dp).border(1.dp, if (b.level > 0) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(14.dp)).padding(6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                BadgeArt(b.art)
                Text(b.name, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center)
                Text("%,d ${b.what}".format(b.reached), style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
                if (mine && b.next > 0) Text("%,d of %,d".format(b.have, b.next), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            }
        }
    }
}

/** A badge's drawing, as the server sends it (server/badgeart.mjs). */
@Composable
private fun BadgeArt(shapes: List<TwSocial.BadgeShape>) {
    val paths = remember(shapes) {
        shapes.mapNotNull { s -> runCatching { Triple(PathParser().parsePathString(s.path).toPath(), Color(android.graphics.Color.parseColor(s.color)), s.opacity) }.getOrNull() }
    }
    Canvas(Modifier.size(56.dp)) {
        scale(size.width / 64f, pivot = Offset.Zero) { paths.forEach { (path, color, opacity) -> drawPath(path, color, opacity) } }
    }
}

/** Where to send a message on to: Everyone, your groups and people. */
@Composable
internal fun ForwardDialog(with: String, m: TwSocial.Message, onDismiss: () -> Unit) {
    val s by TwSocial.state.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var to by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    val places = (listOf(TwSocial.EVERYONE) + s.groups.orEmpty().map { it.id } + s.people.filter { it.id != s.me }.map { it.id }).filter { it != with }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Forward to") },
        text = {
            Column {
                Text("“${m.preview}”", maxLines = 3, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(places, key = { it }) { id ->
                        Row(Modifier.fillMaxWidth().clickable { to = if (id in to) to - id else to + id }, verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(checked = id in to, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                            Text(TwSocial.title(id))
                        }
                    }
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel") } },
        confirmButton = {
            TextButton(
                enabled = !busy && to.isNotEmpty(),
                onClick = {
                    busy = true
                    scope.launch {
                        runCatching {
                            // the ones it reached aren't sent it again
                            to.forEach {
                                TwSocial.forward(with, m.id, it)
                                to = to - it
                            }
                        }.onSuccess {
                            context.toast("Forwarded")
                            onDismiss()
                        }.onFailure { context.toast(it.message ?: "Couldn't send it on") }
                        busy = false
                    }
                },
            ) { Text("Send") }
        },
    )
}
