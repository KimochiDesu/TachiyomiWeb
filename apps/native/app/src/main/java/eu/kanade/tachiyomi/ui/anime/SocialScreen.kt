package eu.kanade.tachiyomi.ui.anime

import android.view.WindowManager
import android.content.ContentValues
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.combinedClickable
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.AddReaction
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Mood
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.Ballot
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SportsEsports
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.LibraryAddCheck
import androidx.compose.material.icons.outlined.ThumbUp
import androidx.compose.material3.FilterChip
import androidx.compose.ui.text.font.FontStyle
import eu.kanade.presentation.more.TachiyomiWebAvatar
import eu.kanade.presentation.more.tachiyomiWebAvatarBytes
import eu.kanade.tachiyomi.data.anime.TwSocialNotifier
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.Reply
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.GroupAdd
import eu.kanade.tachiyomi.data.anime.AnimeSync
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
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.TwMarks
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.text.appendInlineContent
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** Tachiyomi Web: what people on your server shared with you, watch parties you're invited to, and chat. */
/** [inTab]: shown as the Social bottom tab, so without a back arrow. */
class SocialScreen(private val inTab: Boolean = false) : Screen() {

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

        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = {
                        if (!inTab) IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                    },
                    title = { Text("Social") },
                    actions = {
                        TwSocial.person(s.me)?.let { me -> Box(Modifier.padding(horizontal = 8.dp)) { PersonPicture(me, 32.dp) } }
                        if (s.admin) {
                            IconButton(onClick = { navigator.push(ExtensionRequestsScreen()) }) {
                                androidx.compose.material3.BadgedBox(badge = {
                                    if (s.openExtensionRequests > 0) androidx.compose.material3.Badge { Text("${s.openExtensionRequests}") }
                                }) {
                                    Icon(
                                        Icons.Outlined.Extension,
                                        contentDescription = "Extension requests (${s.openExtensionRequests} open)",
                                    )
                                }
                            }
                            IconButton(onClick = { navigator.push(SocialReportsScreen()) }) {
                                androidx.compose.material3.BadgedBox(badge = {
                                    if (s.openReports > 0) androidx.compose.material3.Badge { Text("${s.openReports}") }
                                }) { Icon(Icons.Outlined.Flag, contentDescription = "Reports (${s.openReports} open)") }
                            }
                        }
                    },
                )
            },
        ) { padding ->
          Column(Modifier.padding(padding).fillMaxSize()) {
            if (TwSocial.enabled && loaded && s.available) {
                val unseen = s.shares.count { !it.seen } + s.invites.count { TwSocialNotifier.hiddenUntil(it.id) == 0L }
                val unread = s.conversations.sumOf { it.unread }
                PrimaryTabRow(selectedTabIndex = listOf(0, 1, 3, 2)[tab]) {
                    Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text(if (unseen > 0) "For you ($unseen)" else "For you") })
                    Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text(if (unread > 0) "Chat ($unread)" else "Chat") })
                    Tab(selected = tab == 3, onClick = { tab = 3 }, text = { Text("Comments", maxLines = 1) })
                    Tab(selected = tab == 2, onClick = { tab = 2 }, text = { Text("Sent") })
                }
            }
            // invites you asked to be reminded of stay hidden until then
            val invites = s.invites.filter { TwSocialNotifier.hiddenUntil(it.id).let { at -> at == 0L || at <= System.currentTimeMillis() } }
            when {
                !TwSocial.enabled -> Empty("Not signed in", "Sign in to your Tachiyomi Web account (More) to share with people on your server.", null, null)
                !loaded -> Unit
                !s.available -> Empty("Social isn't available", "Sharing and chat need accounts on your Tachiyomi Web server.", null, null)
                tab == 1 -> SocialChatList(s) { navigator.push(SocialChatScreen(it)) }
                tab == 2 -> SentList(s)
                tab == 3 -> CommentFeed { navigator.push(CommentsScreen(it.kind, it.title)) }
                s.shares.isEmpty() && invites.isEmpty() && s.plans.isEmpty() -> Empty("Nothing yet", "When someone on your server shares a series or an anime with you, it shows up here.", null, null)
                else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                    if (s.plans.isNotEmpty()) item { Header("Planned watch parties") }
                    items(s.plans, key = { "plan" + it.second.id }) { (with, m) ->
                        Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                            Text(
                                "${if (m.from == s.me) "You" else TwSocial.name(m.from)} · ${if (TwSocial.shared(with)) TwSocial.title(with) else "chat with ${TwSocial.name(with)}"}",
                                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            m.plan?.let { PlanView(m, it, with) }
                        }
                    }
                    if (invites.isNotEmpty()) item { Header("Watch parties") }
                    items(invites, key = { "p" + it.id }) { p ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            SeriesCover(p.series, Modifier.width(48.dp))
                            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                Text(p.series.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "${TwSocial.name(p.host)} invited you · ${p.episode.name.ifBlank { "Episode" }} · ${p.members.size} watching",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (p.note.isNotBlank()) Text("“${p.note}”", style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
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
                            IconButton(onClick = {
                                scope.launch {
                                    runCatching { TwSocial.remindParty(p.id, 10) }
                                        .onSuccess { context.toast("We'll remind you in 10 minutes, if it's still on") }
                                        .onFailure { context.toast(it.message ?: "Couldn't set a reminder") }
                                }
                            }) { Icon(Icons.Outlined.Alarm, contentDescription = "Remind me in 10 minutes") }
                            IconButton(onClick = { TwSocial.dismissInvite(p.id) }) { Icon(Icons.Outlined.Close, contentDescription = "Not now") }
                        }
                    }
                    if (s.shares.isNotEmpty()) item { Header("For you") }
                    items(s.shares, key = { "s" + it.id }) { sh ->
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                scope.launch { runCatching { openSeries(navigator, context, sh.series) }.onFailure { context.toast(it.message ?: "Couldn't open it") } }
                            }.padding(horizontal = 16.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            SeriesCover(sh.series, Modifier.width(48.dp))
                            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                Text(sh.series.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = if (sh.seen) FontWeight.Normal else FontWeight.SemiBold)
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 2.dp)) {
                                    PersonPicture(TwSocial.person(sh.from), 20.dp)
                                    Spacer(Modifier.width(6.dp))
                                    Text(TwSocial.name(sh.from), style = MaterialTheme.typography.labelMedium)
                                }
                                Text(
                                    listOfNotNull(
                                        timeText(sh.at),
                                        when (sh.series.kind) {
                                            "anime" -> "Anime"
                                            "book" -> "Book"
                                            else -> null
                                        },
                                        sh.series.sourceName,
                                        if (sh.series.kind == "book") android.text.format.Formatter.formatShortFileSize(context, sh.series.size) else null,
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (sh.note.isNotBlank()) Text("“${sh.note}”", style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                if (sh.series.kind == "book") {
                                    var adding by remember { mutableStateOf(false) }
                                    val added = sh.reaction == "added"
                                    FilterChip(
                                        selected = added,
                                        enabled = !added && !adding,
                                        onClick = {
                                            adding = true
                                            scope.launch {
                                                runCatching { eu.kanade.tachiyomi.data.novel.TwBooks.addShared(sh) }
                                                    .onSuccess { context.toast("Added: it's on its way to your devices") }
                                                    .onFailure { context.toast(it.message ?: "Couldn't add it") }
                                                adding = false
                                            }
                                        },
                                        label = { Text(if (added) "In your library" else "Add to my library") },
                                        leadingIcon = { Icon(if (added) Icons.Outlined.LibraryAddCheck else Icons.Outlined.AddCircleOutline, contentDescription = null, Modifier.size(18.dp)) },
                                    )
                                } else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    for ((r, label) in listOf("like" to "Like", "added" to "Added it")) {
                                        FilterChip(
                                            selected = sh.reaction == r,
                                            onClick = {
                                                scope.launch {
                                                    runCatching { TwSocial.react(sh.id, if (sh.reaction == r) null else r) }
                                                        .onFailure { context.toast(it.message ?: "Couldn't send it") }
                                                }
                                            },
                                            label = { Text(label) },
                                            leadingIcon = { Icon(if (r == "like") Icons.Outlined.ThumbUp else Icons.Outlined.LibraryAddCheck, contentDescription = null, Modifier.size(18.dp)) },
                                        )
                                    }
                                }
                            }
                            IconButton(onClick = { scope.launch { TwSocial.dismiss(sh.id) } }) { Icon(Icons.Outlined.Close, contentDescription = "Remove") }
                        }
                    }
                }
            }
          }
        }
    }

    /** What you recommended, and how people answered. */
    @Composable
    private fun SentList(s: TwSocial.Snapshot) {
        val scope = rememberCoroutineScope()
        if (s.sent.isEmpty()) {
            Empty("Nothing sent yet", "Share an anime from its page (Share) and it shows up here, with how they answered.", null, null)
            return
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(s.sent, key = { it.id }) { sh ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    SeriesCover(sh.series, Modifier.width(48.dp))
                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(sh.series.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(
                            "To ${TwSocial.name(sh.to)} · ${timeText(sh.at)}${if (sh.seen) " · seen" else ""}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (sh.note.isNotBlank()) Text("“${sh.note}”", style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (sh.reaction != null) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                                Icon(
                                    if (sh.reaction == "added") Icons.Outlined.LibraryAddCheck else Icons.Outlined.ThumbUp, contentDescription = null,
                                    Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary,
                                )
                                Text(
                                    " ${TwSocial.name(sh.to)} ${if (sh.reaction == "added") "added it" else "liked it"}",
                                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                    }
                    IconButton(onClick = { scope.launch { TwSocial.takeBack(sh.id) } }) { Icon(Icons.Outlined.Close, contentDescription = "Take back") }
                }
            }
        }
    }

    @Composable
    private fun Header(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 16.dp, top = 12.dp, bottom = 4.dp))
    }
}

/** Pick people on the server: to share a show with, or to invite to a watch party. [everyone]: that chat can be picked too. */
@Composable
fun SocialPeopleDialog(
    title: String,
    action: String,
    withNote: Boolean,
    onDismiss: () -> Unit,
    notePlaceholder: String = "Add a note (optional)",
    noteMax: Int = 500,
    everyone: Boolean = false,
    picked: Set<String> = emptySet(),
    onSend: suspend (List<String>, String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by TwSocial.state.collectAsState()
    var chosen by remember { mutableStateOf(picked) }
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
                        if (everyone) {
                            item(key = TwSocial.EVERYONE) {
                                val on = TwSocial.EVERYONE in chosen
                                Row(
                                    Modifier.fillMaxWidth().clickable { chosen = if (on) chosen - TwSocial.EVERYONE else chosen + TwSocial.EVERYONE },
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Checkbox(checked = on, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                                    EveryonePicture()
                                    Spacer(Modifier.width(10.dp))
                                    Text("Everyone")
                                }
                            }
                        }
                        items(others, key = { it.id }) { p ->
                            Row(
                                Modifier.fillMaxWidth().clickable { chosen = if (p.id in chosen) chosen - p.id else chosen + p.id },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(checked = p.id in chosen, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                                PersonPicture(p, 36.dp, open = false)
                                Spacer(Modifier.width(10.dp))
                                Column {
                                    Text(p.name)
                                    Text(
                                        TwSocial.lastSeenText(p),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (p.online) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
                if (withNote && others.isNotEmpty()) {
                    OutlinedTextField(note, { note = it.take(noteMax) }, placeholder = { Text(notePlaceholder) }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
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

private var typingScreens = 0

/**
 * The keyboard leaves the window where it is: for screens that make room for it themselves (imePadding). Otherwise
 * Android may push the whole window up too, and what you type in ends up far above the keyboard.
 */
@Composable
internal fun OwnKeyboardRoom() {
    val window = androidx.activity.compose.LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        typingScreens++
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        onDispose {
            // the next screen may have asked for it before this one goes
            if (--typingScreens == 0) window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_UNSPECIFIED)
        }
    }
}

/** The Everyone conversation's picture. */
@Composable
private fun EveryonePicture() {
    Box(
        Modifier.size(40.dp).clip(CircleShape).background(MaterialTheme.colorScheme.secondaryContainer),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Outlined.Groups, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
    }
}

/** Someone's profile picture (their letter when they have none) with a dot when online; a tap opens their profile. */
@Composable
internal fun PersonPicture(p: TwSocial.Person?, size: androidx.compose.ui.unit.Dp = 40.dp, open: Boolean = true) {
    Box(
        Modifier.size(size).then(
            if (open && p != null) Modifier.clip(CircleShape).clickable(onClickLabel = "${p.name}'s profile") { SocialUi.profile = p.id } else Modifier,
        ),
    ) {
        TachiyomiWebAvatar(p?.id ?: "", p?.avatar ?: 0, p?.name ?: "?", size)
        if (p?.online == true && size >= 28.dp) {
            Box(
                Modifier.align(Alignment.BottomEnd).size(12.dp).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface).padding(2.dp).clip(CircleShape).background(Color(0xFF34A853)),
            )
        }
    }
}

/** The profile and the report being written, shown over whichever Social screen is open. */
internal object SocialUi {
    var profile by mutableStateOf<String?>(null)
    var report by mutableStateOf<Pair<String, TwSocial.Message?>?>(null)
}

internal fun timeText(at: Long): String {
    val today = android.text.format.DateUtils.isToday(at)
    return (if (today) java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT) else java.text.SimpleDateFormat("MMM d", java.util.Locale.getDefault()))
        .format(java.util.Date(at))
}

/** Saves a picture to the phone's Pictures folder (Android 10 and later); false when it couldn't. */
internal fun savePicture(context: android.content.Context, bytes: ByteArray, name: String): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val type = pictureType(bytes)
    val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, "$name.${type.substringAfter('/')}")
        put(MediaStore.Images.Media.MIME_TYPE, type)
        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Tachiyomi Web")
    }
    val uri = context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
    context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
    return true
}

private fun pictureType(b: ByteArray) = when {
    b.size > 3 && b[0] == 0x89.toByte() && b[1] == 'P'.code.toByte() -> "image/png"
    b.size > 3 && b[0] == 'G'.code.toByte() && b[1] == 'I'.code.toByte() -> "image/gif"
    b.size > 11 && String(b, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
    else -> "image/jpeg"
}

/** Someone's profile (their picture full size, to save) and the report dialog. */
@Composable
internal fun SocialOverlays() {
    val navigator = LocalNavigator.currentOrThrow
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by TwSocial.state.collectAsState()
    var pending by remember { mutableStateOf<ByteArray?>(null) }
    // Android 8 and 9: where to save it is picked by hand
    val createDoc = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/*")) { uri ->
        val bytes = pending
        if (uri != null && bytes != null) {
            runCatching { context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } }
                .onSuccess { context.toast("Saved") }
                .onFailure { context.toast(it.message ?: "Couldn't save it") }
        }
        pending = null
    }
    val profile = SocialUi.profile?.let { id -> s.people.find { it.id == id } }
    if (profile != null) {
        val mine = profile.id == s.me
        AlertDialog(
            onDismissRequest = { SocialUi.profile = null },
            text = {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    TachiyomiWebAvatar(profile.id, profile.avatar, profile.name, 220.dp, shape = RoundedCornerShape(24.dp))
                    Spacer(Modifier.size(12.dp))
                    Text(profile.name, style = MaterialTheme.typography.titleLarge)
                    Text(
                        "@${profile.user} · ${TwSocial.lastSeenText(profile)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    FavoritesRow(profile.id, mine)
                    BadgeList(profile.id, mine)
                    s.notes?.takeIf { !mine }?.let { notes -> PersonNote(profile.id, notes[profile.id].orEmpty()) }
                }
            },
            dismissButton = {
                Row {
                    if (!mine) {
                        TextButton(onClick = {
                            SocialUi.profile = null
                            SocialUi.report = profile.id to null
                        }) { Text("Report") }
                    }
                    if (profile.avatar > 0) {
                        TextButton(onClick = {
                            scope.launch {
                                val bytes = tachiyomiWebAvatarBytes(profile.id, profile.avatar)
                                when {
                                    bytes == null -> context.toast("Couldn't get the picture")
                                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> withContext(Dispatchers.IO) {
                                        runCatching { savePicture(context, bytes, profile.user.ifBlank { profile.name }) }.getOrDefault(false)
                                    }.let { context.toast(if (it) "Saved to Pictures/Tachiyomi Web" else "Couldn't save it") }
                                    else -> {
                                        pending = bytes
                                        createDoc.launch("${profile.user}.${pictureType(bytes).substringAfter('/')}")
                                    }
                                }
                            }
                        }) {
                            Icon(Icons.Outlined.Download, contentDescription = null, Modifier.size(18.dp))
                            Text(" Save")
                        }
                    }
                }
            },
            confirmButton = {
                if (!mine) {
                    TextButton(onClick = {
                        SocialUi.profile = null
                        if (TwSocial.openThread != profile.id) navigator.push(SocialChatScreen(profile.id))
                    }) { Text("Message") }
                } else {
                    TextButton(onClick = { SocialUi.profile = null }) { Text("Close") }
                }
            },
        )
    }
    val report = SocialUi.report
    if (report != null) {
        val (user, message) = report
        var reason by remember(report) { mutableStateOf("") }
        var busy by remember(report) { mutableStateOf(false) }
        val who = TwSocial.name(user)
        AlertDialog(
            onDismissRequest = { if (!busy) SocialUi.report = null },
            title = { Text(if (message != null) "Report a ${if (message.commentKey != null) "comment" else "message"} from $who" else "Report $who") },
            text = {
                Column {
                    if (message != null) Text("“${message.text.take(300)}”", fontStyle = FontStyle.Italic, modifier = Modifier.padding(bottom = 8.dp))
                    Text(
                        "The admins of this server see who you reported${if (message != null) ", what they wrote" else ""} and why. $who isn't told.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    OutlinedTextField(
                        reason, { reason = it.take(500) },
                        placeholder = { Text("What's wrong? (optional)") },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { SocialUi.report = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    busy = true
                    scope.launch {
                        runCatching { TwSocial.report(user, reason.trim(), message) }
                            .onSuccess {
                                context.toast("Reported: this server's admins will look at it")
                                SocialUi.report = null
                            }
                            .onFailure {
                                context.toast(it.message ?: "Couldn't send the report")
                                busy = false
                            }
                    }
                }) { Text("Report") }
            },
        )
    }
}

/** A message's or comment's text with the server's emojis and the names it mentions, and what draws those emojis. */
@Composable
internal fun richText(
    text: String,
    people: List<TwSocial.Person>?,
    me: String,
    emojis: List<TwSocial.CustomEmoji>,
    emojiSize: androidx.compose.ui.unit.Dp = 22.dp,
): Pair<androidx.compose.ui.text.AnnotatedString, Map<String, androidx.compose.foundation.text.InlineTextContent>> {
    val primary = MaterialTheme.colorScheme.primary
    val meBg = MaterialTheme.colorScheme.tertiaryContainer
    val meFg = MaterialTheme.colorScheme.onTertiaryContainer
    // the server's :emojis: as pictures and, in Everyone, the @names of people on the server (yours stand out more)
    val inline = remember(text, emojis, emojiSize) {
        emojis.filter { ":${it.name}:" in text }.associate { e ->
            ":${e.name}:" to androidx.compose.foundation.text.InlineTextContent(
                androidx.compose.ui.text.Placeholder(
                    emojiSize.value.sp, emojiSize.value.sp, androidx.compose.ui.text.PlaceholderVerticalAlign.TextCenter,
                ),
            ) { SocialImage(e.image, Modifier.fillMaxSize()) }
        }
    }
    val spoilerBg = MaterialTheme.colorScheme.onSurfaceVariant
    val spoilerFg = MaterialTheme.colorScheme.surface
    var revealed by remember(text) { mutableStateOf(false) }
    val body = remember(text, people, me, inline, revealed, primary, spoilerBg) {
        fun androidx.compose.ui.text.AnnotatedString.Builder.words(text: String) {
            var last = 0
            for (hit in RICH.findAll(text)) {
                val custom = hit.groups[3]
                if (custom != null) {
                    val key = ":${custom.value}:"
                    if (key !in inline) continue
                    append(text.substring(last, hit.range.first))
                    appendInlineContent(key, key)
                    last = hit.range.last + 1
                    continue
                }
                val g = hit.groups[2] ?: continue
                val p = people?.find { it.user == g.value.lowercase() } ?: continue
                val start = g.range.first - 1
                append(text.substring(last, start))
                val style = if (p.id == me) {
                    androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold, color = meFg, background = meBg)
                } else {
                    androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold, color = primary)
                }
                withStyle(style) { append("@" + g.value) }
                last = g.range.last + 1
            }
            append(text.substring(last))
        }
        fun androidx.compose.ui.text.AnnotatedString.Builder.parts(list: List<TwMarks.Part>) {
            for (p in list) {
                when (p) {
                    is TwMarks.Words -> words(p.text)
                    is TwMarks.Marked -> when (p.mark) {
                        TwMarks.Mark.Bold -> withStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold)) { parts(p.of) }
                        TwMarks.Mark.Italic -> withStyle(androidx.compose.ui.text.SpanStyle(fontStyle = FontStyle.Italic)) { parts(p.of) }
                        TwMarks.Mark.Strike -> withStyle(androidx.compose.ui.text.SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough)) { parts(p.of) }
                        TwMarks.Mark.Spoiler -> if (revealed) {
                            withStyle(androidx.compose.ui.text.SpanStyle(background = spoilerBg.copy(alpha = 0.2f))) { parts(p.of) }
                        } else {
                            withLink(androidx.compose.ui.text.LinkAnnotation.Clickable("spoiler") { revealed = true }) {
                                withStyle(androidx.compose.ui.text.SpanStyle(color = spoilerFg, background = spoilerBg)) { append(" Spoiler, tap to show ") }
                            }
                        }
                    }
                }
            }
        }
        androidx.compose.ui.text.buildAnnotatedString { parts(TwMarks.parse(text)) }
    }
    return body to inline
}

private const val NOTE_MAX = 2000

/** Your private note about someone: saved as you type and when it closes, seen only by you (as on the website). */
@Composable
private fun PersonNote(id: String, saved: String) {
    var text by remember(id) { mutableStateOf(saved) }
    var kept by remember(id) { mutableStateOf(saved) }
    var status by remember(id) { mutableStateOf("Only you can see it") }
    // changed on another device while nothing is being written here
    LaunchedEffect(saved) {
        if (text == kept) text = saved
        kept = saved
    }
    LaunchedEffect(text) {
        val t = text.trim()
        if (t == kept.trim()) return@LaunchedEffect
        delay(800)
        status = "Saving…"
        TwSocial.setNote(id, t) { e ->
            status = if (e == null) "Saved · only you can see it" else e.message ?: "Couldn't save it"
        }
    }
    DisposableEffect(id) {
        onDispose { if (text.trim() != kept.trim()) TwSocial.setNote(id, text.trim()) }
    }
    OutlinedTextField(
        text, { text = it.take(NOTE_MAX) },
        label = { Text("Note") },
        placeholder = { Text("Add a note about this person") },
        supportingText = { Text(status) },
        maxLines = 5,
        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
    )
}

/** Everyone, your groups, then the people on the server: who's online, the last message, unread, muted. */
@Composable
private fun SocialChatList(s: TwSocial.Snapshot, open: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    fun conv(id: String) = s.conversations.find { it.with == id }
    val others = s.people.filter { it.id != s.me }.sortedWith(
        compareBy<TwSocial.Person>({ !it.online }, { -(conv(it.id)?.last?.at ?: 0L) }, { it.name.lowercase() }),
    )
    fun preview(m: TwSocial.Message) = "${if (m.from == s.me) "You" else TwSocial.name(m.from)}: ${m.preview}"
    fun draft(with: String) = SocialDrafts.get(with).takeIf { it.isNotBlank() }?.let { "Draft: ${it.trim()}" }
    var newGroup by remember { mutableStateOf(false) }
    var scores by remember { mutableStateOf(false) }
    if (newGroup) NewGroupDialog(onDismiss = { newGroup = false }, onMade = open)
    if (scores) ScoresDialog { scores = false }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        // an older server has neither
        if (s.groups != null) {
            item(key = "actions") {
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (others.isNotEmpty()) {
                        androidx.compose.material3.AssistChip(onClick = { newGroup = true }, label = { Text("New group") }, leadingIcon = { Icon(Icons.Outlined.GroupAdd, contentDescription = null, Modifier.size(18.dp)) })
                    }
                    androidx.compose.material3.AssistChip(onClick = { scores = true }, label = { Text("Scoreboard") }, leadingIcon = { Icon(Icons.Outlined.EmojiEvents, contentDescription = null, Modifier.size(18.dp)) })
                }
            }
        }
        item(key = TwSocial.EVERYONE) {
            ChatRow(
                "Everyone", draft(TwSocial.EVERYONE) ?: conv(TwSocial.EVERYONE)?.last?.let(::preview) ?: "Everyone on this server",
                conv(TwSocial.EVERYONE)?.unread ?: 0, TwSocial.EVERYONE in s.mutes, person = null, mentions = conv(TwSocial.EVERYONE)?.mentions ?: 0,
                onClick = { open(TwSocial.EVERYONE) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(TwSocial.EVERYONE, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        items(s.groups.orEmpty().sortedWith(compareBy({ -(conv(it.id)?.last?.at ?: 0L) }, { it.name.lowercase() })), key = { it.id }) { g ->
            ChatRow(
                g.name, draft(g.id) ?: conv(g.id)?.last?.let(::preview) ?: "${g.members.size} people",
                conv(g.id)?.unread ?: 0, g.id in s.mutes, person = null, mentions = conv(g.id)?.mentions ?: 0,
                onClick = { open(g.id) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(g.id, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        items(others, key = { it.id }) { p ->
            ChatRow(
                p.name, s.typing[p.id]?.takeIf { it.second > System.currentTimeMillis() }?.let { "typing…" } ?: draft(p.id) ?: conv(p.id)?.last?.let(::preview) ?: TwSocial.lastSeenText(p),
                conv(p.id)?.unread ?: 0, p.id in s.mutes, person = p,
                onClick = { open(p.id) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(p.id, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        if (others.isEmpty()) {
            item { Text("You're the only account on this server.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

/** What was typed in each chat and not sent, kept on this phone for each account. */
private object SocialDrafts {
    private val prefs by lazy { Injekt.get<android.app.Application>().getSharedPreferences("social_drafts", android.content.Context.MODE_PRIVATE) }
    private fun key(with: String) = "${Injekt.get<eu.kanade.domain.sync.SyncPreferences>().accountName.get()}/$with"
    fun get(with: String): String = prefs.getString(key(with), "").orEmpty()
    fun set(with: String, text: String) = prefs.edit().apply { if (text.isBlank()) remove(key(with)) else putString(key(with), text) }.apply()
}

@Composable
private fun ChatRow(
    title: String,
    sub: String,
    unread: Int,
    muted: Boolean,
    person: TwSocial.Person?,
    onClick: () -> Unit,
    onMute: (Boolean) -> Unit,
    mentions: Int = 0,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (person == null) EveryonePicture() else PersonPicture(person)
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
        if (mentions > 0) {
            // someone @mentioned you
            Box(
                Modifier.padding(end = 4.dp).clip(CircleShape).background(MaterialTheme.colorScheme.tertiary).padding(horizontal = 7.dp, vertical = 2.dp)
                    .semantics { contentDescription = "$mentions mention${if (mentions == 1) "" else "s"} of you" },
            ) { Text("@", color = MaterialTheme.colorScheme.onTertiary, style = MaterialTheme.typography.labelSmall) }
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

/** A conversation: with one person, a group, or everyone on the server. */
class SocialChatScreen(private val with: String) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        val messages = s.threads[with]
        val group = s.groups?.find { it.id == with }
        val shared = with == TwSocial.EVERYONE || group != null
        // who can be @mentioned: they're all in it
        val among = if (group != null) s.people.filter { it.id in group.members } else s.people
        var info by remember { mutableStateOf(false) }
        var field by remember {
            val draft = SocialDrafts.get(with)
            mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(draft, androidx.compose.ui.text.TextRange(draft.length)))
        }
        val text = field.text
        var sending by remember { mutableStateOf(false) }
        // @mentions in Everyone and groups: who matches what's typed after the @ before the cursor
        val typed = if (shared && field.selection.collapsed) {
            MENTION_TYPED.find(text.take(field.selection.start))
        } else {
            null
        }
        val suggestions = typed?.let { t ->
            val q = t.groupValues[1].lowercase()
            among.filter { it.id != s.me && it.user.isNotEmpty() }
                .filter { it.user.startsWith(q) || it.name.lowercase().split(Regex("\\s+")).any { w -> w.startsWith(q) } }
                .sortedWith(compareBy({ !it.online }, { it.name.lowercase() }))
                .take(6)
        }.orEmpty()
        // :sm… → emojis, as on Discord
        val typedEmoji = if (typed == null && field.selection.collapsed) EMOJI_TYPED.find(text.take(field.selection.start)) else null
        val emojiHits = remember(typedEmoji?.groupValues?.get(1), s.emojis) {
            typedEmoji?.let { eu.kanade.tachiyomi.data.anime.TwEmoji.search(context, it.groupValues[1], s.emojis, 8) }.orEmpty()
        }
        fun insert(insertText: String, replaceBack: Int = 0) {
            val end = field.selection.end
            val start = (field.selection.start - replaceBack).coerceAtLeast(0)
            val next = text.substring(0, start) + insertText + text.substring(end)
            field = androidx.compose.ui.text.input.TextFieldValue(next, androidx.compose.ui.text.TextRange(start + insertText.length))
        }
        var picture by remember { mutableStateOf<ByteArray?>(null) }
        // the message being answered
        var replying by remember { mutableStateOf<TwSocial.Message?>(null) }
        // the message of yours being changed
        var editing by remember { mutableStateOf<TwSocial.Message?>(null) }
        // what you were typing is still there when you come back
        LaunchedEffect(text, editing == null) { if (editing == null) SocialDrafts.set(with, text) }
        // the first message you hadn't read when you came
        var firstNew by remember { mutableStateOf<String?>(null) }
        // a message jumped to from its answer, lit up for a moment
        var flash by remember { mutableStateOf<String?>(null) }
        var picker by remember { mutableStateOf(false) }
        var newPoll by remember { mutableStateOf(false) }
        var newPlan by remember { mutableStateOf(false) }
        var more by remember { mutableStateOf(false) }
        // null: closed; true: only the pinned ones
        var finding by remember { mutableStateOf<Boolean?>(null) }
        var reactFor by remember { mutableStateOf<String?>(null) }
        var forwarding by remember { mutableStateOf<TwSocial.Message?>(null) }
        var viewing by remember { mutableStateOf<String?>(null) }
        val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) scope.launch { picture = preparePicture(context, uri) ?: run { context.toast("Couldn't read that picture"); null } }
        }
        fun react(id: String, e: String) {
            scope.launch { runCatching { TwSocial.reactToMessage(with, id, e) }.onFailure { context.toast(it.message ?: "Couldn't react") } }
        }
        fun mention(p: TwSocial.Person) {
            val t = typed ?: return
            val end = field.selection.start
            val start = end - t.groupValues[1].length - 1
            val next = text.substring(0, start) + "@${p.user} " + text.substring(end)
            field = androidx.compose.ui.text.input.TextFieldValue(next, androidx.compose.ui.text.TextRange(start + p.user.length + 2))
        }
        val list = rememberLazyListState()
        val muted = with in s.mutes
        val person = s.people.find { it.id == with }
        val typing = s.typing[with]?.takeIf { it.second > System.currentTimeMillis() }
        val theirRead = s.conversations.find { it.with == with }?.theirRead ?: 0L
        // read receipts: under the newest of my messages they've read
        val seenId = if (shared) null else messages?.lastOrNull { it.from == s.me && it.at <= theirRead }?.id
        val lastMine = messages?.lastOrNull { it.from == s.me }?.id
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        OwnKeyboardRoom()
        // on screen: its messages are read as they come, and don't notify
        WhileOnScreen(
            {
                TwSocial.openThread = with
                val unread = TwSocial.state.value.conversations.find { it.with == with }?.unread ?: 0
                scope.launch {
                    runCatching { TwSocial.openMessages(with) }
                        .onSuccess {
                            val now = TwSocial.state.value
                            if (unread > 0) firstNew = now.threads[with]?.filter { it.from != now.me }?.takeLast(unread)?.firstOrNull()?.id
                        }
                        .onFailure { context.toast(it.message ?: "Couldn't load the messages") }
                }
            },
            { if (TwSocial.openThread == with) TwSocial.openThread = null },
        )
        // left it, or was removed
        var wasIn by remember { mutableStateOf(false) }
        LaunchedEffect(group == null) {
            if (group != null) {
                wasIn = true
            } else if (wasIn && s.groups != null) {
                context.toast("You're no longer in this group")
                navigator.pop()
            }
        }
        LaunchedEffect(messages?.size) {
            if (!messages.isNullOrEmpty()) list.scrollToItem(messages.size - 1)
        }
        // pictures make the list longer once they load, and the keyboard makes its place shorter: at the newest message,
        // it stays there
        LaunchedEffect(list) {
            var newest = true
            snapshotFlow { list.isScrollInProgress to list.canScrollForward }.collect { (scrolling, more) ->
                if (scrolling) {
                    newest = !more
                } else if (newest && more) {
                    list.scrollToItem(list.layoutInfo.totalItemsCount - 1)
                }
            }
        }
        // answering or changing a message: ready to type
        val composer = remember { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        LaunchedEffect(replying?.id, editing?.id) {
            if (replying != null || editing != null) {
                // once the message's menu is gone, which has the focus until then
                delay(150)
                runCatching { composer.requestFocus() }
                keyboard?.show()
            }
        }
        fun jumpTo(id: String) {
            val i = messages?.indexOfFirst { it.id == id } ?: -1
            if (i < 0) {
                context.toast("That message is no longer here")
                return
            }
            scope.launch {
                list.animateScrollToItem(i, -200)
                flash = id
                delay(1200)
                if (flash == id) flash = null
            }
        }
        fun stopEditing() {
            editing = null
            val draft = SocialDrafts.get(with)
            field = androidx.compose.ui.text.input.TextFieldValue(draft, androidx.compose.ui.text.TextRange(draft.length))
        }
        fun send() {
            if ((text.isBlank() && picture == null && editing?.image == null) || sending) return
            val answers = replying
            val changing = editing
            sending = true
            if (changing != null) {
                scope.launch {
                    runCatching {
                        val t = withContext(Dispatchers.IO) { eu.kanade.tachiyomi.data.anime.TwEmoji.replaceShortcodes(context, text.trim(), s.emojis) }
                        if (t != changing.text) TwSocial.editMessage(with, changing.id, t)
                    }
                        .onSuccess { stopEditing() }
                        .onFailure { context.toast(it.message ?: "Couldn't change it") }
                    sending = false
                }
                return
            }
            scope.launch {
                runCatching {
                    val t = withContext(Dispatchers.IO) { eu.kanade.tachiyomi.data.anime.TwEmoji.replaceShortcodes(context, text.trim(), s.emojis) }
                    val image = picture?.let { TwSocial.uploadImage(it) }
                    TwSocial.sendMessage(with, t, image, answers?.id)
                }
                    .onSuccess {
                        field = androidx.compose.ui.text.input.TextFieldValue("")
                        picture = null
                        if (replying == answers) replying = null
                    }
                    .onFailure { context.toast(it.message ?: "Couldn't send") }
                sending = false
            }
        }

        SocialOverlays()
        if (info && group != null) GroupDialog(group) { info = false }
        if (newPoll) NewPollDialog(with) { newPoll = false }
        if (newPlan) NewPlanDialog(with) { newPlan = false }
        finding?.let { pinned ->
            MessagesDialog(with, messages.orEmpty(), pinned, onJump = { finding = null; jumpTo(it) }, onDismiss = { finding = null })
        }
        if (picker) EmojiPickerSheet(onPick = { e -> insert(e) }, onDismiss = { picker = false })
        reactFor?.let { id -> EmojiPickerSheet(onPick = { e -> react(id, e); reactFor = null }, onDismiss = { reactFor = null }) }
        forwarding?.let { m -> ForwardDialog(with, m) { forwarding = null } }
        viewing?.let { id -> PictureViewer(id) { viewing = null } }
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Row(
                            if (group != null) Modifier.clickable(onClickLabel = "Who's in it") { info = true } else Modifier,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (person != null) {
                                PersonPicture(person, 36.dp)
                                Spacer(Modifier.width(10.dp))
                            }
                            Column {
                                Text(TwSocial.title(with), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                val sub = when {
                                    typing != null -> if (shared) "${TwSocial.name(typing.first)} is typing…" else "typing…"
                                    group != null -> "${group.members.size} people, ${group.members.count { TwSocial.person(it)?.online == true }} online"
                                    with == TwSocial.EVERYONE -> s.people.count { it.online && it.id != s.me }.let { if (it > 0) "$it other${if (it == 1) "" else "s"} online" else "Nobody else is online" }
                                    else -> TwSocial.lastSeenText(person)
                                }
                                Text(
                                    sub, style = MaterialTheme.typography.labelSmall,
                                    color = if (typing != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontStyle = if (typing != null) FontStyle.Italic else FontStyle.Normal,
                                )
                            }
                        }
                    },
                    actions = {
                        IconButton(onClick = { finding = false }) { Icon(Icons.Outlined.Search, contentDescription = "Search this chat") }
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
            Column(Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize().imePadding()) {
                PinnedBar(messages.orEmpty()) { finding = true }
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
                                val before = messages.getOrNull(i - 1)
                                val newDay = before == null || !sameDay(before.at, m.at)
                                val showName = shared && !mine && (newDay || before?.from != m.from)
                                // the sender's picture goes beside the last of a run (same person, a few minutes apart)
                                val after = messages.getOrNull(i + 1)
                                val lastOfRun = after == null || after.from != m.from || after.at - m.at > 5 * 60_000 || !sameDay(m.at, after.at)
                                if (newDay) DayLine(m.at)
                                if (m.id == firstNew) NewLine()
                                Bubble(
                                    m, mine, with, if (showName) TwSocial.name(m.from) else null, among.takeIf { shared }, s.me, s.emojis,
                                    lit = flash == m.id,
                                    picture = lastOfRun,
                                    onReply = {
                                        if (editing != null) stopEditing()
                                        replying = m
                                    },
                                    onEdit = {
                                        replying = null
                                        picture = null
                                        editing = m
                                        field = androidx.compose.ui.text.input.TextFieldValue(m.text, androidx.compose.ui.text.TextRange(m.text.length))
                                    }.takeIf { mine && s.groups != null && m.poll == null && m.plan == null && m.game == null },
                                    onOpenReply = ::jumpTo,
                                    onReact = { e -> react(m.id, e) },
                                    onMoreReactions = { reactFor = m.id },
                                    onDelete = {
                                        scope.launch { runCatching { TwSocial.deleteMessage(with, m.id) }.onFailure { context.toast(it.message ?: "Couldn't delete it") } }
                                    },
                                    onOpenImage = { viewing = it },
                                    onPin = {
                                        scope.launch { runCatching { TwSocial.pin(with, m.id, m.pinnedAt == 0L) }.onFailure { context.toast(it.message ?: "Couldn't pin it") } }
                                    },
                                    onForward = { forwarding = m }.takeIf { m.poll == null && m.plan == null && m.game == null },
                                )
                                if (m.id == seenId) {
                                    Text(
                                        if (m.id == lastMine) "Seen" else "Seen up to here",
                                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.fillMaxWidth().padding(end = 4.dp), textAlign = androidx.compose.ui.text.style.TextAlign.End,
                                    )
                                }
                            }
                        }
                    }
                }
                if (emojiHits.isNotEmpty()) {
                    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer)) {
                        emojiHits.forEach { h ->
                            Row(
                                Modifier.fillMaxWidth().clickable {
                                    eu.kanade.tachiyomi.data.anime.TwEmoji.used(context, h.emoji)
                                    insert("${h.emoji} ", (typedEmoji?.groupValues?.get(1)?.length ?: 0) + 1)
                                }.padding(horizontal = 16.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                EmojiGlyph(h.emoji, 28.dp)
                                Text(h.label, Modifier.padding(start = 12.dp))
                            }
                        }
                    }
                }
                editing?.let { e ->
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.Edit, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Text("Editing your message", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                            Text(e.preview, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        IconButton(onClick = ::stopEditing) { Icon(Icons.Outlined.Close, contentDescription = "Don't change it") }
                    }
                }
                replying?.let { r ->
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Reply, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Text(
                                "Replying to ${if (r.from == s.me) "yourself" else TwSocial.name(r.from)}",
                                style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary,
                            )
                            Text(
                                r.preview, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        IconButton(onClick = { replying = null }) { Icon(Icons.Outlined.Close, contentDescription = "Don't reply to it") }
                    }
                }
                picture?.let { bytes ->
                    Row(Modifier.fillMaxWidth().padding(start = 12.dp, top = 6.dp), verticalAlignment = Alignment.Top) {
                        coil3.compose.AsyncImage(
                            model = bytes, contentDescription = "The picture to send",
                            modifier = Modifier.heightIn(max = 120.dp).widthIn(max = 200.dp).clip(RoundedCornerShape(8.dp)),
                        )
                        IconButton(onClick = { picture = null }) { Icon(Icons.Outlined.Close, contentDescription = "Don't send the picture") }
                    }
                }
                if (suggestions.isNotEmpty()) {
                    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer)) {
                        suggestions.forEach { p ->
                            Row(
                                Modifier.fillMaxWidth().clickable { mention(p) }.padding(horizontal = 16.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                PersonPicture(p, 32.dp)
                                Column(Modifier.padding(start = 12.dp)) {
                                    Text(p.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("@${p.user}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    // changing a message changes its text only
                    if (editing == null) IconButton(onClick = { pickImage.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) {
                        Icon(Icons.Outlined.AddPhotoAlternate, contentDescription = "Send a picture")
                    }
                    if (editing == null) Box {
                        IconButton(onClick = { more = true }) { Icon(Icons.Outlined.AddCircleOutline, contentDescription = "Poll, watch party or game") }
                        DropdownMenu(expanded = more, onDismissRequest = { more = false }) {
                            DropdownMenuItem(text = { Text("Poll") }, leadingIcon = { Icon(Icons.Outlined.Ballot, contentDescription = null) }, onClick = { more = false; newPoll = true })
                            DropdownMenuItem(text = { Text("Plan a watch party") }, leadingIcon = { Icon(Icons.Outlined.Event, contentDescription = null) }, onClick = { more = false; newPlan = true })
                            DropdownMenuItem(text = { Text("Guess the cover") }, leadingIcon = { Icon(Icons.Outlined.SportsEsports, contentDescription = null) }, onClick = {
                                more = false
                                scope.launch { runCatching { TwSocial.startGame(with) }.onFailure { context.toast(it.message ?: "Couldn't start it") } }
                            })
                        }
                    }
                    OutlinedTextField(
                        field,
                        {
                            field = if (it.text.length > 2000) it.copy(text = it.text.take(2000)) else it
                            if (it.text.isNotBlank() && it.text != text) TwSocial.sendTyping(with)
                        },
                        // a picture from the keyboard (GIFs, stickers) or pasted
                        modifier = Modifier.weight(1f).focusRequester(composer).contentReceiver { content ->
                            val uri = content.clipEntry.clipData.let { c -> (0 until c.itemCount).firstNotNullOfOrNull { c.getItemAt(it).uri } }
                            if (uri != null) {
                                scope.launch { picture = preparePicture(context, uri) ?: run { context.toast("Couldn't read that picture"); null } }
                                null
                            } else {
                                content
                            }
                        },
                        placeholder = {
                            Text(if (shared) "Message (@ to mention someone)" else "Message", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        },
                        trailingIcon = { IconButton(onClick = { picker = true }) { Icon(Icons.Outlined.Mood, contentDescription = "Emoji") } },
                        maxLines = 4,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { send() }),
                    )
                    IconButton(enabled = !sending && (text.isNotBlank() || picture != null || editing?.image != null), onClick = { send() }) {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send")
                    }
                }
            }
        }
    }

    /** Between two days: "Today", "Yesterday", "Monday", or the date. */
    @Composable
    private fun DayLine(at: Long) {
        Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
            Text(
                remember(at) { dayText(at) },
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 12.dp, vertical = 4.dp),
            )
        }
    }

    /** Above the first message you hadn't read. */
    @Composable
    private fun NewLine() {
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.material3.HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.primary)
            Text("New messages", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            androidx.compose.material3.HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.primary)
        }
    }

    /** A message: hold it to react, to answer it, to delete it (yours) or report it (someone else's). */
    @OptIn(ExperimentalFoundationApi::class)
    @Composable
    private fun Bubble(
        m: TwSocial.Message,
        mine: Boolean,
        with: String,
        name: String?,
        people: List<TwSocial.Person>?,
        me: String,
        emojis: List<TwSocial.CustomEmoji>,
        lit: Boolean,
        /** the sender's picture beside it (not on yours) */
        picture: Boolean,
        onReply: () -> Unit,
        /** null: it can't be changed */
        onEdit: (() -> Unit)?,
        onOpenReply: (String) -> Unit,
        onReact: (String) -> Unit,
        onMoreReactions: () -> Unit,
        onDelete: () -> Unit,
        onOpenImage: (String) -> Unit,
        onPin: () -> Unit,
        /** null: it can't be sent on */
        onForward: (() -> Unit)?,
    ) {
        val mentionsMe = me.isNotEmpty() && me in m.mentions
        val jumbo = remember(m.text, emojis) { m.text.isNotBlank() && eu.kanade.tachiyomi.data.anime.TwEmoji.onlyEmoji(m.text, emojis) }
        val emojiSize = if (jumbo) 48.dp else 22.dp
        val (body, inline) = richText(m.text, people, me, emojis, emojiSize)
        // the day is on the line above
        val time = remember(m.at) { java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(m.at)) }
        var menu by remember { mutableStateOf(false) }
        Column(Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
          Row(verticalAlignment = Alignment.Bottom) {
           // under 28 dp: no online dot
           if (!mine) Box(Modifier.width(34.dp)) { if (picture) PersonPicture(TwSocial.person(m.from), 26.dp) }
           Box {
            Column(
                Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(16.dp))
                    .combinedClickable(onClick = {}, onLongClick = { menu = true }, onLongClickLabel = "React")
                    .background(
                        when {
                            jumbo && m.image == null -> androidx.compose.ui.graphics.Color.Transparent
                            mine -> MaterialTheme.colorScheme.primaryContainer
                            else -> MaterialTheme.colorScheme.surfaceContainerHigh
                        },
                    )
                    .then(
                        when {
                            lit -> Modifier.border(2.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(16.dp))
                            mentionsMe -> Modifier.border(2.dp, MaterialTheme.colorScheme.tertiary, RoundedCornerShape(16.dp))
                            else -> Modifier
                        },
                    )
                    .padding(if (m.image != null) 4.dp else 0.dp)
                    .padding(horizontal = if (m.image != null) 0.dp else 12.dp, vertical = if (m.image != null) 0.dp else 8.dp),
            ) {
                if (name != null) {
                    Text(
                        name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = if (m.image != null) 8.dp else 0.dp),
                    )
                }
                if (m.forwarded) Text("Forwarded", Modifier.padding(horizontal = if (m.image != null) 8.dp else 0.dp), style = MaterialTheme.typography.labelSmall, fontStyle = FontStyle.Italic)
                // what it answers: tap to go there
                m.reply?.let { r ->
                    Column(
                        Modifier.padding(bottom = 4.dp).clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f))
                            .clickable(onClickLabel = "Show the message") { onOpenReply(r.id) }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                    ) {
                        Text(
                            if (r.from == me) "You" else TwSocial.name(r.from),
                            style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            TwMarks.plain(r.text), maxLines = 2, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                m.image?.let { id ->
                    SocialImage(
                        id,
                        Modifier.widthIn(max = 260.dp).heightIn(max = 300.dp).clip(RoundedCornerShape(12.dp)).clickable { onOpenImage(id) },
                        contentScale = androidx.compose.ui.layout.ContentScale.Fit,
                    )
                }
                if (m.text.isNotBlank()) {
                    Text(
                        body,
                        inlineContent = inline,
                        fontSize = if (jumbo) 40.sp else androidx.compose.ui.unit.TextUnit.Unspecified,
                        lineHeight = if (jumbo) 48.sp else androidx.compose.ui.unit.TextUnit.Unspecified,
                        color = if (mine) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(horizontal = if (m.image != null) 8.dp else 0.dp, vertical = if (m.image != null) 4.dp else 0.dp),
                    )
                }
                m.poll?.let { PollView(m, it, with) }
                m.plan?.let { PlanView(m, it, with) }
                m.game?.let { GameView(it) }
                Text(
                    if (m.edited) "edited · $time" else time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.align(Alignment.End).padding(horizontal = if (m.image != null) 8.dp else 0.dp),
                )
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                // quick reactions, then the rest
                Row(Modifier.padding(horizontal = 8.dp)) {
                    QUICK_REACTIONS.forEach { e ->
                        Box(
                            Modifier.size(40.dp).clip(CircleShape).clickable {
                                menu = false
                                onReact(e)
                            },
                            contentAlignment = Alignment.Center,
                        ) { Text(e, fontSize = 22.sp) }
                    }
                }
                DropdownMenuItem(
                    text = { Text("Reply") },
                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Reply, contentDescription = null) },
                    onClick = {
                        menu = false
                        onReply()
                    },
                )
                DropdownMenuItem(
                    text = { Text("More reactions") },
                    leadingIcon = { Icon(Icons.Outlined.AddReaction, contentDescription = null) },
                    onClick = {
                        menu = false
                        onMoreReactions()
                    },
                )
                DropdownMenuItem(
                    text = { Text(if (m.pinnedAt > 0) "Unpin" else "Pin") },
                    leadingIcon = { Icon(Icons.Outlined.PushPin, contentDescription = null) },
                    onClick = {
                        menu = false
                        onPin()
                    },
                )
                if (onForward != null) {
                    DropdownMenuItem(
                        text = { Text("Forward") },
                        leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Forward, contentDescription = null) },
                        onClick = {
                            menu = false
                            onForward()
                        },
                    )
                }
                if (onEdit != null) {
                    DropdownMenuItem(
                        text = { Text("Edit") },
                        leadingIcon = { Icon(Icons.Outlined.Edit, contentDescription = null) },
                        onClick = {
                            menu = false
                            onEdit()
                        },
                    )
                }
                if (mine) {
                    DropdownMenuItem(
                        text = { Text("Delete for everyone") },
                        leadingIcon = { Icon(Icons.Outlined.Delete, contentDescription = null) },
                        onClick = {
                            menu = false
                            onDelete()
                        },
                    )
                } else {
                    DropdownMenuItem(
                        text = { Text("Report this message") },
                        leadingIcon = { Icon(Icons.Outlined.Flag, contentDescription = null) },
                        onClick = {
                            menu = false
                            SocialUi.report = m.from to m
                        },
                    )
                }
            }
           }
          }
          Box(Modifier.padding(start = if (mine) 0.dp else 34.dp)) { ReactionsRow(m.reactions, me, mine, onReact) }
        }
    }
}

/**
 * Admins: extensions people asked for. They're installed on the server (for the website) from the website's
 * Browse → Extensions, where the repo's signing key is checked: Install opens it there.
 */
class ExtensionRequestsScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        var requests by remember { mutableStateOf<List<TwSocial.ExtensionRequest>?>(null) }
        var showDone by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(s.openExtensionRequests) {
            runCatching { TwSocial.extensionRequests() }
                .onSuccess { requests = it }
                .onFailure {
                    requests = emptyList()
                    context.toast(it.message ?: "Couldn't load the requests")
                }
        }
        fun act(r: TwSocial.ExtensionRequest, action: String) = scope.launch {
            runCatching { TwSocial.actOnExtensionRequest(r.id, action) }
                .onSuccess {
                    requests = requests?.map { if (it.id == r.id) it.copy(status = if (action == "installed") "installed" else "dismissed") else it }
                    context.toast(if (action == "installed") "Marked as installed: they're told" else "Dismissed")
                }
                .onFailure { context.toast(it.message ?: "Couldn't do it") }
        }
        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Extension requests") },
                )
            },
        ) { padding ->
            val list = requests
            when {
                list == null -> Unit
                list.isEmpty() -> Box(Modifier.padding(padding).fillMaxSize()) {
                    Empty(
                        "Nobody asked for an extension",
                        "Only admins install extensions on the server. Others ask for one from Browse → Extensions on the website, or from an extension's page in the app.",
                        null,
                        null,
                    )
                }
                else -> {
                    val open = list.filter { it.status == "open" }
                    val done = list.filter { it.status != "open" }
                    LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                        if (open.isEmpty()) item { Text("Nothing open.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        items((if (showDone) open + done else open), key = { it.id }) { r ->
                            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                                Text(r.name, style = MaterialTheme.typography.titleMedium)
                                Text(
                                    listOfNotNull(
                                        if (r.kind == "anime") "Anime" else "Manga",
                                        if (r.lang == "all") "Multi" else r.lang.ifBlank { null },
                                        r.version.ifBlank { null },
                                        runCatching { java.net.URI(r.repoUrl).host }.getOrNull(),
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(
                                    "Asked for by " + r.by.joinToString(", ") { TwSocial.name(it) }.ifBlank { "someone" },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                r.notes.filterValues { it.isNotBlank() }.forEach { (who, note) ->
                                    Text("“$note” · ${TwSocial.name(who)}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp))
                                }
                                if (r.status == "open") {
                                    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(onClick = {
                                            val kind = if (r.kind == "anime") "?kind=anime" else ""
                                            runCatching {
                                                context.startActivity(
                                                    android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(AnimeSync.websiteUrl("/browse/tab/extensions$kind"))),
                                                )
                                            }.onFailure { context.toast("No browser to open the website") }
                                        }) { Text("Install on the website") }
                                        TextButton(onClick = { act(r, "installed") }) { Text("Done") }
                                        TextButton(onClick = { act(r, "dismiss") }) { Text("Dismiss") }
                                    }
                                } else {
                                    Text(
                                        if (r.status == "installed") "Installed" else "Dismissed",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(top = 4.dp),
                                    )
                                }
                            }
                        }
                        if (done.isNotEmpty()) {
                            item {
                                TextButton(onClick = { showDone = !showDone }, modifier = Modifier.padding(horizontal = 8.dp)) {
                                    Text(if (showDone) "Hide handled requests" else "Show handled requests (${done.size})")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Admins: what people reported in Social (as Settings → Account on the website). */
class SocialReportsScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        var reports by remember { mutableStateOf<List<TwSocial.Report>?>(null) }
        var showDone by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(s.openReports) {
            runCatching { TwSocial.reports() }
                .onSuccess { reports = it }
                .onFailure {
                    reports = emptyList()
                    context.toast(it.message ?: "Couldn't load the reports")
                }
        }
        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Reports") },
                )
            },
        ) { padding ->
            val list = reports
            when {
                list == null -> Unit
                list.isEmpty() -> Box(Modifier.padding(padding).fillMaxSize()) {
                    Empty("Nobody reported anything", "People report accounts and messages from Social; they show up here.", null, null)
                }
                else -> {
                    val open = list.filter { it.status == "open" }
                    val done = list.filter { it.status != "open" }
                    LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                        if (open.isEmpty()) item { Text("Nothing open.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        items((if (showDone) open + done else open), key = { it.id }) { r ->
                            ReportRow(r) { action ->
                                scope.launch {
                                    runCatching { TwSocial.actOnReport(r.id, action) }
                                        .onSuccess { updated ->
                                            reports = reports?.map { if (it.id == r.id) updated else it }
                                            context.toast(
                                                when (action) {
                                                    "delete-message" -> "Message deleted"
                                                    "resolve" -> "Marked as handled"
                                                    else -> "Dismissed"
                                                },
                                            )
                                        }
                                        .onFailure { context.toast(it.message ?: "Couldn't do it") }
                                }
                            }
                        }
                        if (done.isNotEmpty()) {
                            item {
                                TextButton(onClick = { showDone = !showDone }, modifier = Modifier.padding(horizontal = 8.dp)) {
                                    Text(if (showDone) "Hide handled reports" else "Show handled reports (${done.size})")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun ReportRow(r: TwSocial.Report, act: (String) -> Unit) {
        val open = r.status == "open"
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            PersonPicture(TwSocial.person(r.user))
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(TwSocial.name(r.user), fontWeight = FontWeight.SemiBold)
                Text(
                    "reported by ${TwSocial.name(r.from)} · ${timeText(r.at)}",
                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (r.messageText != null) {
                    Text(
                        "“${r.messageText}”${if (r.inEveryone) " (in Everyone)" else " (in a private chat)"}",
                        fontStyle = FontStyle.Italic, modifier = Modifier.padding(top = 4.dp),
                    )
                }
                Text(r.reason.ifBlank { "No reason given" }, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 2.dp))
                if (open) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                        if (r.messageText != null) {
                            androidx.compose.material3.AssistChip(onClick = { act("delete-message") }, label = { Text("Delete message") })
                        }
                        androidx.compose.material3.AssistChip(onClick = { act("resolve") }, label = { Text("Handled") })
                        androidx.compose.material3.AssistChip(onClick = { act("dismiss") }, label = { Text("Dismiss") })
                    }
                } else {
                    Text(
                        (if (r.status == "resolved") "Handled" else "Dismissed") + (r.by?.let { " by ${TwSocial.name(it)}" } ?: ""),
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

private fun dayOf(at: Long): java.time.LocalDate =
    java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).toLocalDate()

private fun sameDay(a: Long, b: Long) = dayOf(a) == dayOf(b)

private fun dayText(at: Long): String {
    val day = dayOf(at)
    val today = java.time.LocalDate.now()
    val days = java.time.temporal.ChronoUnit.DAYS.between(day, today)
    val pattern = when {
        days == 0L -> return "Today"
        days == 1L -> return "Yesterday"
        days in 2L..6L -> "EEEE"
        day.year == today.year -> "MMMMd"
        else -> "yMMMMd"
    }
    val locale = java.util.Locale.getDefault()
    return day.format(java.time.format.DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, pattern), locale))
}

/** an @mention in a message: the sign-in name (a–z 0–9 - _), as the server finds them */
private val MENTION = Regex("(^|[^\\w@])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,31})(?![\\w-])")

/** an @mention, or one of the server's :emojis: */
private val RICH = Regex("(^|[^\\w@])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,31})(?![\\w-])|:([a-z0-9_]{2,32}):")

/** an :emoji being typed (two letters at least), up to the cursor */
private val EMOJI_TYPED = Regex("(?:^|[^\\w:]):([a-zA-Z0-9_+-]{2,32})$")

/** an @mention being typed, up to the cursor */
private val MENTION_TYPED = Regex("(?:^|[^\\w@])@([a-zA-Z0-9_-]{0,32})$")
