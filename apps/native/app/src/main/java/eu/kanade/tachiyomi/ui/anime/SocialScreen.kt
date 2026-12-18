package eu.kanade.tachiyomi.ui.anime

import android.content.ContentValues
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.material.icons.outlined.Alarm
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

        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = { Text("Social") },
                    actions = {
                        if (s.admin) {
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
                PrimaryTabRow(selectedTabIndex = tab) {
                    Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text(if (unseen > 0) "For you ($unseen)" else "For you") })
                    Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text(if (unread > 0) "Chat ($unread)" else "Chat") })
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
                s.shares.isEmpty() && invites.isEmpty() -> Empty("Nothing yet", "When someone on your server shares a series or an anime with you, it shows up here.", null, null)
                else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                    if (invites.isNotEmpty()) item { Header("Watch parties") }
                    items(invites, key = { "p" + it.id }) { p ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Cover(p.series)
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
                                            // manga: open it from its source, as on the website; else find it by its title
                                            val id = TwSocial.localManga(sh.series)
                                            if (id != null) {
                                                navigator.push(eu.kanade.tachiyomi.ui.manga.MangaScreen(id))
                                            } else {
                                                context.toast("Its extension isn't installed on this phone: searching for it")
                                                navigator.push(eu.kanade.tachiyomi.ui.browse.source.globalsearch.GlobalSearchScreen(sh.series.title))
                                            }
                                        }
                                    }.onFailure { context.toast(it.message ?: "Couldn't open it") }
                                }
                            }.padding(horizontal = 16.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Cover(sh.series)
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
                                        if (sh.series.kind == "anime") "Anime" else null,
                                        sh.series.sourceName,
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (sh.note.isNotBlank()) Text("“${sh.note}”", style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
                    Cover(sh.series)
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
fun SocialPeopleDialog(
    title: String,
    action: String,
    withNote: Boolean,
    onDismiss: () -> Unit,
    notePlaceholder: String = "Add a note (optional)",
    noteMax: Int = 500,
    onSend: suspend (List<String>, String) -> Unit,
) {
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
private fun savePicture(context: android.content.Context, bytes: ByteArray, name: String): Boolean {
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
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    TachiyomiWebAvatar(profile.id, profile.avatar, profile.name, 220.dp, shape = RoundedCornerShape(24.dp))
                    Spacer(Modifier.size(12.dp))
                    Text(profile.name, style = MaterialTheme.typography.titleLarge)
                    Text(
                        "@${profile.user} · ${TwSocial.lastSeenText(profile)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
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
            title = { Text(if (message != null) "Report a message from $who" else "Report $who") },
            text = {
                Column {
                    if (message != null) Text("“${message.text.take(300)}”", fontStyle = FontStyle.Italic, modifier = Modifier.padding(bottom = 8.dp))
                    Text(
                        "The admins of this server see who you reported${if (message != null) ", the message" else ""} and why. $who isn't told.",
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
                        runCatching { TwSocial.report(user, reason.trim(), message?.id) }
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
                conv(TwSocial.EVERYONE)?.unread ?: 0, TwSocial.EVERYONE in s.mutes, person = null,
                onClick = { open(TwSocial.EVERYONE) },
                onMute = { m -> scope.launch { runCatching { TwSocial.setMuted(TwSocial.EVERYONE, m) }.onFailure { context.toast(it.message ?: "Couldn't change it") } } },
            )
        }
        items(others, key = { it.id }) { p ->
            ChatRow(
                p.name, s.typing[p.id]?.takeIf { it.second > System.currentTimeMillis() }?.let { "typing…" } ?: conv(p.id)?.last?.let(::preview) ?: TwSocial.lastSeenText(p),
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

@Composable
private fun ChatRow(
    title: String,
    sub: String,
    unread: Int,
    muted: Boolean,
    person: TwSocial.Person?,
    onClick: () -> Unit,
    onMute: (Boolean) -> Unit,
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
        val typing = s.typing[with]?.takeIf { it.second > System.currentTimeMillis() }
        val theirRead = s.conversations.find { it.with == with }?.theirRead ?: 0L
        // read receipts: under the newest of my messages they've read
        val seenId = if (with == TwSocial.EVERYONE) null else messages?.lastOrNull { it.from == s.me && it.at <= theirRead }?.id
        val lastMine = messages?.lastOrNull { it.from == s.me }?.id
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

        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (person != null) {
                                PersonPicture(person, 36.dp)
                                Spacer(Modifier.width(10.dp))
                            }
                            Column {
                                Text(TwSocial.title(with), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                val sub = when {
                                    typing != null -> if (with == TwSocial.EVERYONE) "${TwSocial.name(typing.first)} is typing…" else "typing…"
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
                Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        text,
                        {
                            text = it.take(2000)
                            if (it.isNotBlank()) TwSocial.sendTyping(with)
                        },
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

    /** A message; someone else's: hold it to report it. */
    @OptIn(ExperimentalFoundationApi::class)
    @Composable
    private fun Bubble(m: TwSocial.Message, mine: Boolean, name: String?) {
        val time = remember(m.at) { timeText(m.at) }
        var menu by remember { mutableStateOf(false) }
        Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
          Box {
            Column(
                Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(16.dp))
                    .combinedClickable(onClick = {}, onLongClick = if (mine) null else ({ menu = true }), onLongClickLabel = if (mine) null else "Report")
                    .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                if (name != null) Text(name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
                Text(m.text, color = if (mine) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface)
                Text(time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.End))
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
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
