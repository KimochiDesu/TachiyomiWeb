package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.AddReaction
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.TwEmoji
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

// Tachiyomi Web: comments on a series, as on the website: one thread per title for everyone on the server.

private const val COMMENT_MAX = 2000

/** How many comments a series has; null while that isn't known (signed out, no accounts on the server, offline). */
@Composable
internal fun rememberCommentCount(kind: String, title: String?): Int? {
    var key by remember(kind, title) { mutableStateOf<String?>(null) }
    LaunchedEffect(kind, title) {
        if (title.isNullOrBlank() || !TwSocial.enabled) return@LaunchedEffect
        runCatching { key = TwSocial.loadComments(kind, title) }
    }
    val all by TwSocial.comments.collectAsState()
    return key?.let { all[it] }?.count { !it.deleted }
}

@Composable
internal fun CommentsButton(kind: String, title: String, onClick: () -> Unit) {
    val count = rememberCommentCount(kind, title) ?: return
    OutlinedButton(onClick = onClick) {
        Icon(Icons.Outlined.Forum, contentDescription = null)
        Spacer(Modifier.width(8.dp))
        Text(if (count > 0) "Comments ($count)" else "Comments")
    }
}

/** Social's Comments tab: the newest comments on any series. */
@Composable
internal fun CommentFeed(open: (TwSocial.FeedComment) -> Unit) {
    val s by TwSocial.state.collectAsState()
    val changes by TwSocial.commentChanges.collectAsState()
    var list by remember { mutableStateOf<List<TwSocial.FeedComment>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(changes) {
        runCatching { TwSocial.commentFeed() }
            .onSuccess {
                list = it
                error = null
            }
            .onFailure { error = it.message ?: "Couldn't load the comments" }
    }
    val comments = list
    if (comments.isNullOrEmpty()) {
        Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
            when {
                error != null -> Text(error!!, color = MaterialTheme.colorScheme.error)
                comments == null -> CircularProgressIndicator()
                else -> Text(
                    "No comments yet. Open a series and tap Comments to write the first one.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        items(comments, key = { it.comment.id }) { f ->
            Row(Modifier.fillMaxWidth().clickable { open(f) }.padding(horizontal = 16.dp, vertical = 10.dp)) {
                PersonPicture(TwSocial.person(f.comment.from), 36.dp)
                Column(Modifier.padding(start = 12.dp)) {
                    Text(f.title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        "${TwSocial.name(f.comment.from)} · ${timeText(f.comment.at)}${if (f.comment.parent != null) " · a reply" else ""}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (f.comment.spoiler && f.comment.from != s.me) {
                        Text("Spoiler", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        val (body, inline) = richText(f.comment.text, s.people, s.me, s.emojis)
                        Text(body, inlineContent = inline, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

/** [series]: what the website opens from the comment (TwSocial.Series as JSON); null keeps the thread's own. */
class CommentsScreen(private val kind: String, private val title: String, private val series: String? = null) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val s by TwSocial.state.collectAsState()
        val all by TwSocial.comments.collectAsState()
        var key by remember { mutableStateOf<String?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        var attempt by remember { mutableIntStateOf(0) }
        var top by rememberSaveable { mutableStateOf(false) }
        var field by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
        var spoiler by rememberSaveable { mutableStateOf(false) }
        var replyTo by remember { mutableStateOf<TwSocial.Comment?>(null) }
        var editing by remember { mutableStateOf<TwSocial.Comment?>(null) }
        var deleting by remember { mutableStateOf<TwSocial.Comment?>(null) }
        var reactFor by remember { mutableStateOf<String?>(null) }
        var shown by remember { mutableStateOf(setOf<String>()) } // spoilers opened
        var busy by remember { mutableStateOf(false) }
        val focus = remember { FocusRequester() }

        OwnKeyboardRoom()
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        LaunchedEffect(attempt) {
            error = null
            if (TwSocial.state.value.people.isEmpty()) TwSocial.load()
            runCatching { key = TwSocial.loadComments(kind, title) }.onFailure { error = it.message ?: "Couldn't load the comments" }
        }

        val list = key?.let { all[it] }
        val roots = remember(list, top) {
            val r = list.orEmpty().filter { it.parent == null }
            if (top) r.sortedWith(compareByDescending<TwSocial.Comment> { c -> c.reactions.values.sumOf { it.size } }.thenByDescending { it.at }) else r.sortedByDescending { it.at }
        }
        val replies = remember(list) { list.orEmpty().filter { it.parent != null }.sortedBy { it.at }.groupBy { it.parent } }
        // each comment, then its answers
        val rows = remember(roots, replies) { roots.flatMap { listOf(it) + replies[it.id].orEmpty() } }

        fun run(work: suspend () -> Unit) = scope.launch { runCatching { work() }.onFailure { context.toast(it.message ?: "That didn't work") } }
        fun reset() {
            field = TextFieldValue()
            spoiler = false
            replyTo = null
            editing = null
        }
        fun write(text: String) {
            field = TextFieldValue(text, TextRange(text.length))
            runCatching { focus.requestFocus() }
        }
        fun react(id: String, emoji: String) = run { key?.let { TwSocial.reactToComment(it, id, emoji) } }
        fun send() {
            if (busy || field.text.isBlank()) return
            busy = true
            scope.launch {
                runCatching {
                    val text = withContext(Dispatchers.IO) { TwEmoji.replaceShortcodes(context, field.text.trim(), s.emojis) }
                    val e = editing
                    val k = key
                    if (e != null && k != null) {
                        TwSocial.editComment(k, e.id, text, spoiler)
                    } else {
                        TwSocial.postComment(kind, title, series?.let { JSONObject(it) }, text, replyTo?.id, spoiler)
                    }
                }.onSuccess { reset() }.onFailure { context.toast(it.message ?: "Couldn't send it") }
                busy = false
            }
        }

        SocialOverlays()
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Column {
                            Text("Comments")
                            Text(title, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    },
                    actions = {
                        FilterChip(selected = top, onClick = { top = !top }, label = { Text(if (top) "Top" else "Newest") }, modifier = Modifier.padding(end = 12.dp))
                    },
                )
            },
            bottomBar = {
                if (list != null) {
                    Column(Modifier.background(MaterialTheme.colorScheme.surfaceContainer).navigationBarsPadding().imePadding().padding(horizontal = 12.dp, vertical = 8.dp)) {
                        val about = editing ?: replyTo
                        if (about != null) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    if (editing != null) "Editing your comment" else "Replying to ${TwSocial.name(about.from)}",
                                    style = MaterialTheme.typography.labelMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                IconButton(onClick = { reset() }) { Icon(Icons.Outlined.Close, contentDescription = "Cancel") }
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                field,
                                { if (it.text.length <= COMMENT_MAX) field = it },
                                placeholder = { Text(if (replyTo != null) "Write a reply" else "Add a comment") },
                                modifier = Modifier.weight(1f).heightIn(max = 160.dp).focusRequester(focus),
                            )
                            IconButton(onClick = { send() }, enabled = !busy && field.text.isNotBlank()) {
                                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = if (editing != null) "Save" else "Post")
                            }
                        }
                        FilterChip(selected = spoiler, onClick = { spoiler = !spoiler }, label = { Text("Spoiler") })
                    }
                }
            },
        ) { padding ->
            if (rows.isEmpty()) {
                Column(
                    Modifier.padding(padding).fillMaxSize().padding(32.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    when {
                        error != null -> {
                            Text(error!!, color = MaterialTheme.colorScheme.error)
                            TextButton(onClick = { attempt++ }) { Text("Retry") }
                        }
                        list == null -> CircularProgressIndicator()
                        else -> Text(
                            "No comments yet. What did you think of it? Everyone on this server who reads $title sees what you write here.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                return@Scaffold
            }
            LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
                items(rows, key = { it.id }) { c ->
                    if (c.parent == null && c != rows.first()) HorizontalDivider(Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                    CommentRow(
                        c = c,
                        s = s,
                        hidden = c.spoiler && c.from != s.me && c.id !in shown,
                        onShow = { shown = shown + c.id },
                        onReply = {
                            editing = null
                            // an answer to an answer goes in the same thread, and mentions its writer
                            replyTo = if (c.parent == null) c else list?.find { it.id == c.parent } ?: c
                            val at = TwSocial.person(c.from)?.user?.takeIf { c.parent != null && c.from != s.me }?.let { "@$it " }.orEmpty()
                            write(if (at.isNotEmpty() && at !in field.text) at + field.text else field.text)
                        },
                        onReact = { react(c.id, it) },
                        onMoreReactions = { reactFor = c.id },
                        onEdit = {
                            replyTo = null
                            editing = c
                            spoiler = c.spoiler
                            write(c.text)
                        },
                        onDelete = { deleting = c },
                        onReport = { SocialUi.report = c.from to TwSocial.Message(c.id, c.from, c.text, c.at, commentKey = key) },
                    )
                }
            }
        }
        reactFor?.let { id ->
            EmojiPickerSheet(
                onPick = {
                    react(id, it)
                    reactFor = null
                },
                onDismiss = { reactFor = null },
            )
        }
        deleting?.let { c ->
            AlertDialog(
                onDismissRequest = { deleting = null },
                title = { Text(if (c.from == s.me) "Delete your comment?" else "Delete ${TwSocial.name(c.from)}'s comment for everyone?") },
                dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
                confirmButton = {
                    TextButton(onClick = {
                        deleting = null
                        run {
                            key?.let {
                                TwSocial.deleteComment(it, c.id)
                                TwSocial.loadComments(kind, title)
                            }
                        }
                    }) { Text("Delete") }
                },
            )
        }
    }

    @Composable
    private fun CommentRow(
        c: TwSocial.Comment,
        s: TwSocial.Snapshot,
        hidden: Boolean,
        onShow: () -> Unit,
        onReply: () -> Unit,
        onReact: (String) -> Unit,
        onMoreReactions: () -> Unit,
        onEdit: () -> Unit,
        onDelete: () -> Unit,
        onReport: () -> Unit,
    ) {
        val mine = c.from == s.me
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        Row(
            Modifier.fillMaxWidth()
                .background(if (s.me in c.mentions) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.3f) else androidx.compose.ui.graphics.Color.Transparent)
                .padding(start = if (c.parent != null) 56.dp else 16.dp, end = 8.dp, top = 8.dp),
        ) {
            PersonPicture(TwSocial.person(c.from).takeUnless { c.deleted }, if (c.parent != null) 28.dp else 36.dp)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (c.deleted) "Deleted" else TwSocial.name(c.from), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    Text(" · ${timeText(c.at)}${if (c.edited) " · edited" else ""}", style = MaterialTheme.typography.labelSmall, color = muted)
                }
                when {
                    c.deleted -> Text("This comment was deleted.", color = muted, modifier = Modifier.padding(bottom = 8.dp))
                    hidden -> Row(
                        Modifier.padding(vertical = 4.dp).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest)
                            .clickable(onClick = onShow).padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.VisibilityOff, contentDescription = null, Modifier.size(18.dp))
                        Text("  Spoiler: tap to show")
                    }
                    else -> {
                        if (c.spoiler) Text("Spoiler", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                        val (body, inline) = richText(c.text, s.people, s.me, s.emojis)
                        Text(body, inlineContent = inline)
                    }
                }
                if (c.deleted) return@Column
                ReactionsRow(c.reactions, s.me, false, onReact)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = onReply, contentPadding = PaddingValues(horizontal = 4.dp)) { Text("Reply") }
                    IconButton(onClick = onMoreReactions) { Icon(Icons.Outlined.AddReaction, contentDescription = "Add a reaction", Modifier.size(20.dp), tint = muted) }
                    var menu by remember { mutableStateOf(false) }
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = "More", Modifier.size(20.dp), tint = muted) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            @Composable
                            fun entry(label: String, onClick: () -> Unit) = DropdownMenuItem(
                                text = { Text(label) },
                                onClick = {
                                    menu = false
                                    onClick()
                                },
                            )
                            if (mine) entry("Edit", onEdit)
                            if (mine || s.admin) entry("Delete", onDelete)
                            if (!mine) entry("Report", onReport)
                        }
                    }
                }
            }
        }
    }
}
