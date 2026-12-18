package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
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

/** Tachiyomi Web: what people on your server shared with you, watch parties you're invited to, and chat. */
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
        var tab by rememberSaveable { mutableIntStateOf(0) }
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        // what's on screen doesn't notify
        WhileOnScreen({ TwSocial.screens++ }, { TwSocial.screens-- })
        LaunchedEffect(Unit) {
            TwSocial.load()
            loaded = true
        }
        // what's on screen counts as seen
        LaunchedEffect(s.shares.count { !it.seen }, tab) {
            if (tab == 0 && s.shares.any { !it.seen }) {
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
          Column(Modifier.padding(padding).fillMaxSize()) {
            if (TwSocial.enabled && loaded && s.available) {
                val unseen = s.shares.count { !it.seen } + s.invites.size
                val unread = s.conversations.sumOf { it.unread }
                PrimaryTabRow(selectedTabIndex = tab) {
                    Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text(if (unseen > 0) "For you ($unseen)" else "For you") })
                    Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text(if (unread > 0) "Chat ($unread)" else "Chat") })
                }
            }
            when {
                !TwSocial.enabled -> Empty("Not signed in", "Sign in to your Tachiyomi Web account (More) to share with people on your server.", null, null)
                !loaded -> Unit
                !s.available -> Empty("Social isn't available", "Sharing and chat need accounts on your Tachiyomi Web server.", null, null)
                tab == 1 -> SocialChatList(s) { navigator.push(SocialChatScreen(it)) }
                s.shares.isEmpty() && s.invites.isEmpty() -> Empty("Nothing yet", "When someone on your server shares a series or an anime with you, it shows up here.", null, null)
                else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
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

/** Runs [start] while the screen is on screen (started), [stop] when it leaves it or goes away. */
@Composable
internal fun WhileOnScreen(start: () -> Unit, stop: () -> Unit) {
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        var on = false
        val observer = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_START && !on) {
                on = true
                start()
            } else if (e == Lifecycle.Event.ON_STOP && on) {
                on = false
                stop()
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
            if (on) stop()
        }
    }
}

@Composable
private fun Initial(name: String, everyone: Boolean = false, online: Boolean = false) {
    Box(Modifier.size(40.dp)) {
        Box(
            Modifier.size(40.dp).clip(CircleShape).background(MaterialTheme.colorScheme.secondaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            if (everyone) {
                Icon(Icons.Outlined.Groups, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
            } else {
                Text(name.take(1).uppercase(), color = MaterialTheme.colorScheme.onSecondaryContainer, fontWeight = FontWeight.SemiBold)
            }
        }
        if (online) {
            Box(
                Modifier.align(Alignment.BottomEnd).size(12.dp).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface).padding(2.dp).clip(CircleShape).background(Color(0xFF34A853)),
            )
        }
    }
}

/** Everyone, then the people on the server: who's online, the last message, unread, muted. */
@Composable
private fun SocialChatList(s: TwSocial.Snapshot, open: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    fun conv(id: String) = s.conversations.find { it.with == id }
    val others = s.people.filter { it.id != s.me }.sortedWith(
        compareBy<TwSocial.Person>({ !it.online }, { -(conv(it.id)?.last?.at ?: 0L) }, { it.name.lowercase() }),
    )
    fun preview(m: TwSocial.Message) = "${if (m.from == s.me) "You" else TwSocial.name(m.from)}: ${m.text}"
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        item(key = TwSocial.EVERYONE) {
            ChatRow(
                "Everyone", conv(TwSocial.EVERYONE)?.last?.let(::preview) ?: "Everyone on this server",
                conv(TwSocial.EVERYONE)?.unread ?: 0, TwSocial.EVERYONE in s.mutes, everyone = true, online = false,
                onClick = { open(TwSocial.EVERYONE) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(TwSocial.EVERYONE, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        items(others, key = { it.id }) { p ->
            ChatRow(
                p.name, conv(p.id)?.last?.let(::preview) ?: if (p.online) "Online" else "Offline",
                conv(p.id)?.unread ?: 0, p.id in s.mutes, everyone = false, online = p.online,
                onClick = { open(p.id) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(p.id, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        if (others.isEmpty()) {
            item { Text("You're the only account on this server.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

@Composable
private fun ChatRow(
    title: String,
    sub: String,
    unread: Int,
    muted: Boolean,
    everyone: Boolean,
    online: Boolean,
    onClick: () -> Unit,
    onMute: (Boolean) -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Initial(title, everyone, online)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (unread > 0) FontWeight.SemiBold else FontWeight.Normal)
                if (muted) {
                    Icon(
                        Icons.Outlined.NotificationsOff, contentDescription = "Muted",
                        Modifier.padding(start = 6.dp).size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Text(sub, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (unread > 0) {
            Box(
                Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.primary).padding(horizontal = 7.dp, vertical = 2.dp),
            ) { Text("$unread", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelSmall) }
        }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = "More options for $title") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text(if (muted) "Unmute" else "Mute") },
                    leadingIcon = { Icon(if (muted) Icons.Outlined.Notifications else Icons.Outlined.NotificationsOff, contentDescription = null) },
                    onClick = {
                        menu = false
                        onMute(!muted)
                    },
                )
            }
        }
    }
}

/** A conversation: with one person, or with everyone on the server. */
class SocialChatScreen(private val with: String) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        val messages = s.threads[with]
        var text by rememberSaveable { mutableStateOf("") }
        var sending by remember { mutableStateOf(false) }
        val list = rememberLazyListState()
        val muted = with in s.mutes
        val person = s.people.find { it.id == with }
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        // on screen: its messages are read as they come, and don't notify
        WhileOnScreen(
            {
                TwSocial.openThread = with
                scope.launch { runCatching { TwSocial.openMessages(with) }.onFailure { context.toast(it.message ?: "Couldn't load the messages") } }
            },
            { if (TwSocial.openThread == with) TwSocial.openThread = null },
        )
        LaunchedEffect(messages?.size) {
            if (!messages.isNullOrEmpty()) list.scrollToItem(messages.size - 1)
        }
        fun send() {
            val t = text.trim()
            if (t.isEmpty() || sending) return
            sending = true
            scope.launch {
                runCatching { TwSocial.sendMessage(with, t) }
                    .onSuccess { text = "" }
                    .onFailure { context.toast(it.message ?: "Couldn't send") }
                sending = false
            }
        }

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Column {
                            Text(TwSocial.title(with), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val sub = when {
                                with == TwSocial.EVERYONE -> s.people.count { it.online && it.id != s.me }.let { if (it > 0) "$it other${if (it == 1) "" else "s"} online" else "Nobody else is online" }
                                person?.online == true -> "Online"
                                else -> "Offline"
                            }
                            Text(sub, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    },
                    actions = {
                        IconButton(onClick = {
                            scope.launch {
                                runCatching { TwSocial.setMuted(with, !muted) }
                                    .onSuccess { context.toast(if (!muted) "Muted: no notifications from this conversation" else "Unmuted") }
                                    .onFailure { context.toast(it.message ?: "Couldn't change it") }
                            }
                        }) {
                            Icon(
                                if (muted) Icons.Outlined.NotificationsOff else Icons.Outlined.Notifications,
                                contentDescription = if (muted) "Unmute" else "Mute",
                            )
                        }
                    },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    when {
                        messages == null -> Unit
                        messages.isEmpty() -> Text(
                            "No messages yet. Say hi!",
                            Modifier.align(Alignment.Center),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        else -> LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
                            items(messages.size, key = { messages[it].id }) { i ->
                                val m = messages[i]
                                val mine = m.from == s.me
                                val showName = with == TwSocial.EVERYONE && !mine && messages.getOrNull(i - 1)?.from != m.from
                                Bubble(m, mine, if (showName) TwSocial.name(m.from) else null)
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        text,
                        { text = it.take(2000) },
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("Message") },
                        maxLines = 4,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { send() }),
                    )
                    IconButton(enabled = !sending && text.isNotBlank(), onClick = { send() }) {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send")
                    }
                }
            }
        }
    }

    @Composable
    private fun Bubble(m: TwSocial.Message, mine: Boolean, name: String?) {
        val time = remember(m.at) {
            val d = java.util.Date(m.at)
            val today = android.text.format.DateUtils.isToday(m.at)
            (if (today) java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT) else java.text.SimpleDateFormat("MMM d", java.util.Locale.getDefault())).format(d)
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
            Column(
                Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(16.dp))
                    .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                if (name != null) Text(name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
                Text(m.text, color = if (mine) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface)
                Text(time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.End))
            }
        }
    }
}
