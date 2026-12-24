package eu.kanade.tachiyomi.ui.anime

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddReaction
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.gif.AnimatedImageDecoder
import coil3.gif.GifDecoder
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.tachiyomi.data.anime.AnimeDb
import eu.kanade.tachiyomi.data.anime.TwEmoji
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

// Tachiyomi Web: pictures, reactions and emojis in Social's chat, as on the website.

/** quick reactions, held on a message */
internal val QUICK_REACTIONS = listOf("👍", "❤️", "😂", "😮", "😢", "🔥")

private var socialLoader: ImageLoader? = null

/** with an animated decoder: GIFs and animated emojis play */
private fun socialLoader(context: Context): ImageLoader =
    socialLoader ?: ImageLoader.Builder(context.applicationContext)
        .components {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) add(AnimatedImageDecoder.Factory()) else add(GifDecoder.Factory())
        }
        .build()
        .also { socialLoader = it }

/** A picture from Social (sent in chat, or a server emoji); [pixels]: shown only that wide, stretched: blurred. */
@Composable
internal fun SocialImage(id: String, modifier: Modifier = Modifier, contentScale: ContentScale = ContentScale.Fit, pixels: Int? = null) {
    val context = LocalContext.current
    val request = remember(id, pixels) {
        val (url, headers) = TwSocial.imageUrl(id)
        ImageRequest.Builder(context)
            .data(url)
            .httpHeaders(NetworkHeaders.Builder().apply { headers.forEach { (k, v) -> set(k, v) } }.build())
            .memoryCacheKey("tw-social-$id-${pixels ?: ""}")
            .diskCacheKey("tw-social-$id")
            .apply { if (pixels != null) size(coil3.size.Size(pixels, coil3.size.Dimension.Undefined)).precision(coil3.size.Precision.EXACT) }
            .build()
    }
    AsyncImage(model = request, imageLoader = socialLoader(context), contentDescription = if (pixels != null) "A blurred cover" else null, contentScale = contentScale, modifier = modifier)
}

/** An emoji as text, or the server's own :name: as its picture. */
@Composable
internal fun EmojiGlyph(emoji: String, size: Dp = 24.dp) {
    val custom = Regex("^:([a-z0-9_]{2,32}):$").find(emoji)?.groupValues?.get(1)
    val image = custom?.let { TwSocial.emojiImage(it) }
    if (image != null) {
        SocialImage(image, Modifier.size(size))
    } else {
        Text(emoji, fontSize = (size.value * 0.8f).sp, lineHeight = (size.value).sp)
    }
}

/** The reactions under a message: tap one to add yours or take it back, hold it to see who. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
internal fun ReactionsRow(reactions: Map<String, List<String>>, me: String, alignEnd: Boolean, onToggle: (String) -> Unit) {
    if (reactions.isEmpty()) return
    val context = LocalContext.current
    FlowRow(
        Modifier.padding(top = 2.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp, if (alignEnd) Alignment.End else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        reactions.forEach { (emoji, who) ->
            val mine = me in who
            Row(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer)
                    .border(1.dp, if (mine) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(50))
                    .combinedClickable(
                        onClick = {
                            TwEmoji.used(context, emoji)
                            onToggle(emoji)
                        },
                        onLongClick = {
                            context.toast(who.joinToString { if (it == me) "You" else TwSocial.name(it) } + " reacted with $emoji")
                        },
                    )
                    .padding(horizontal = 8.dp, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                EmojiGlyph(emoji, 18.dp)
                Spacer(Modifier.width(4.dp))
                Text("${who.size}", style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

/** The emoji picker, as on Discord: search, this server's, recently used, the categories and a skin tone. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EmojiPickerSheet(onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val s by TwSocial.state.collectAsState()
    val data by produceState<TwEmoji.Data?>(null) { value = withContext(Dispatchers.IO) { TwEmoji.load(context) } }
    var query by remember { mutableStateOf("") }
    var skin by remember { mutableIntStateOf(TwEmoji.skin(context)) }
    val grid = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    fun pick(e: String) {
        TwEmoji.used(context, e)
        onPick(e)
    }
    // the sections: (title, emojis); custom ones are ":name:"
    val sections = remember(data, s.emojis, skin) {
        val d = data ?: return@remember emptyList()
        buildList {
            TwEmoji.recent(context).takeIf { it.isNotEmpty() }?.let { add("Recently used" to it) }
            if (s.emojis.isNotEmpty()) add("This server" to s.emojis.map { ":${it.name}:" })
            d.groups.forEachIndexed { i, g -> if (g != null) add(g to d.list.filter { it.group == i }.map { it.withSkin(skin) }) }
        }
    }
    val results = remember(query, data, s.emojis, skin) {
        if (query.isBlank() || data == null) null else TwEmoji.search(context, query, s.emojis, 200)
    }
    // admins: a new emoji of the server, right here (a picture, then its name)
    var adding by remember { mutableStateOf<ByteArray?>(null) }
    var addName by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    val pickEmojiImage = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        if (uri != null) scope.launch { adding = emojiPicture(context, uri) ?: run { context.toast("Couldn't read that picture"); null } }
    }
    adding?.let { bytes ->
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { adding = null },
            title = { Text("Add an emoji") },
            text = {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        AsyncImage(model = bytes, contentDescription = null, modifier = Modifier.size(48.dp))
                        Spacer(Modifier.width(12.dp))
                        OutlinedTextField(
                            addName, { addName = it.lowercase().filter { c -> c in 'a'..'z' || c in '0'..'9' || c == '_' }.take(32) },
                            singleLine = true, label = { Text("Name") }, prefix = { Text(":") }, suffix = { Text(":") },
                        )
                    }
                    Text(
                        "Everyone on the server can use it as :name:, in messages and reactions.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            },
            confirmButton = {
                androidx.compose.material3.TextButton(
                    enabled = !saving && Regex("^[a-z0-9_]{2,32}$").matches(addName),
                    onClick = {
                        saving = true
                        scope.launch {
                            runCatching { TwSocial.addEmoji(addName, bytes) }
                                .onSuccess {
                                    context.toast("Added :$addName:")
                                    adding = null
                                    addName = ""
                                }
                                .onFailure { context.toast(it.message ?: "Couldn't add it") }
                            saving = false
                        }
                    },
                ) { Text("Add") }
            },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { adding = null }) { Text("Cancel") } },
        )
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().heightIn(max = 520.dp).padding(horizontal = 12.dp)) {
            if (s.admin) {
                androidx.compose.material3.FilledTonalButton(
                    onClick = { pickEmojiImage.launch(androidx.activity.result.PickVisualMediaRequest(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    modifier = Modifier.padding(bottom = 8.dp),
                ) {
                    Icon(Icons.Outlined.AddReaction, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Add emoji")
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    query, { query = it },
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                    placeholder = { Text("Find the perfect emoji") },
                )
                Text(
                    listOf("✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿")[skin],
                    fontSize = 24.sp,
                    modifier = Modifier
                        .padding(start = 8.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable {
                            skin = (skin + 1) % 6
                            TwEmoji.setSkin(context, skin)
                        }
                        .padding(6.dp),
                )
            }
            if (results == null && sections.isNotEmpty()) {
                // jump to a category
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 6.dp)) {
                    var index = 0
                    sections.forEach { (title, list) ->
                        val at = index
                        Text(
                            title,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(RoundedCornerShape(50))
                                .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                                .clickable { scope.launch { grid.scrollToItem(at) } }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                        )
                        index += 1 + list.size
                    }
                }
            }
            LazyVerticalGrid(
                columns = GridCells.Adaptive(44.dp),
                state = grid,
                modifier = Modifier.fillMaxWidth().weight(1f, fill = false).heightIn(min = 200.dp),
                contentPadding = PaddingValues(bottom = 16.dp),
            ) {
                if (results != null) {
                    if (results.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Text("No emoji for “$query”", Modifier.padding(16.dp)) }
                    items(results, key = { "r" + it.emoji }) { h -> EmojiCell(h.emoji) { pick(h.emoji) } }
                } else {
                    sections.forEach { (title, list) ->
                        item(span = { GridItemSpan(maxLineSpan) }, key = "h$title") {
                            Text(title, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp))
                        }
                        items(list.size, key = { "$title$it" }) { i -> EmojiCell(list[i]) { pick(list[i]) } }
                    }
                }
            }
        }
    }
}

@Composable
private fun EmojiCell(emoji: String, onClick: () -> Unit) {
    Box(Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        EmojiGlyph(emoji, 30.dp)
    }
}

/** A picture full screen, with Save. */
@Composable
internal fun PictureViewer(id: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.92f)).clickable(onClick = onDismiss)) {
            SocialImage(id, Modifier.fillMaxSize().padding(8.dp))
            Row(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                IconButton(onClick = {
                    scope.launch {
                        val bytes = TwSocial.imageBytes(id)
                        context.toast(
                            if (bytes != null && savePicture(context, bytes, "picture-${id.take(8)}")) "Saved to Pictures/Tachiyomi Web" else "Couldn't save it",
                        )
                    }
                }) { Icon(Icons.Outlined.Download, contentDescription = "Save", tint = androidx.compose.ui.graphics.Color.White) }
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, contentDescription = "Close", tint = androidx.compose.ui.graphics.Color.White) }
            }
        }
    }
}

/** An emoji picture: at most 128 px, PNG (GIFs as they are, so they still move). */
internal suspend fun emojiPicture(context: Context, uri: android.net.Uri): ByteArray? = withContext(Dispatchers.IO) {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@withContext null
    if (bytes.size > 6 && String(bytes, 0, 6, Charsets.ISO_8859_1).startsWith("GIF8")) return@withContext bytes
    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@withContext null
    val scale = minOf(1f, 128f / maxOf(bmp.width, bmp.height))
    val scaled = if (scale < 1f) Bitmap.createScaledBitmap(bmp, maxOf(1, (bmp.width * scale).toInt()), maxOf(1, (bmp.height * scale).toInt()), true) else bmp
    val out = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.PNG, 100, out)
    out.toByteArray()
}

/**
 * A picture to send: big photos made smaller (at most 2048 px, JPEG), GIFs and small pictures as they are.
 */
internal suspend fun preparePicture(context: Context, uri: android.net.Uri): ByteArray? = withContext(Dispatchers.IO) {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@withContext null
    val gif = bytes.size > 6 && String(bytes, 0, 6, Charsets.ISO_8859_1).startsWith("GIF8")
    if (gif || bytes.size <= 400 * 1024) return@withContext bytes
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val longest = maxOf(bounds.outWidth, bounds.outHeight)
    if (longest <= 0) return@withContext bytes
    var sample = 1
    while (longest / (sample * 2) >= 2048) sample *= 2
    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@withContext bytes
    val scale = minOf(1f, 2048f / maxOf(bmp.width, bmp.height))
    val scaled = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
    val out = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 86, out)
    out.toByteArray().takeIf { it.size < bytes.size } ?: bytes
}

/** A poll under its question: tap an option to vote, tap it again to take the vote back, hold it to see who chose it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PollView(m: TwSocial.Message, poll: TwSocial.Poll, with: String) {
    val s by TwSocial.state.collectAsState()
    val context = LocalContext.current
    val navigator = LocalNavigator.currentOrThrow
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val total = poll.options.sumOf { it.votes.size }
    val most = poll.options.maxOfOrNull { it.votes.size } ?: 0
    val winners = if (poll.closed && most > 0) poll.options.filter { it.votes.size == most } else emptyList()
    fun run(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            runCatching { work() }.onFailure { context.toast(it.message ?: "Couldn't do that") }
            busy = false
        }
    }
    Column(Modifier.width(260.dp).padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        poll.options.forEachIndexed { i, o ->
            val mine = s.me in o.votes
            val share = if (total > 0) o.votes.size.toFloat() / total else 0f
            val bar = MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                    .drawBehind { drawRect(bar, size = size.copy(width = size.width * share)) }
                    .border(1.dp, if (mine) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(10.dp))
                    .combinedClickable(
                        onClickLabel = if (mine) "Take your vote back" else "Vote for it",
                        onClick = { if (!poll.closed) run { TwSocial.votePoll(with, m.id, if (mine) null else i) } },
                        onLongClickLabel = "Who chose it",
                        onLongClick = { context.toast(o.votes.joinToString { if (it == s.me) "You" else TwSocial.name(it) }.ifEmpty { "No votes yet" }) },
                    )
                    .semantics { selected = mine }
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (mine || o in winners) {
                    Icon(if (o in winners) Icons.Outlined.EmojiEvents else Icons.Outlined.Check, contentDescription = if (o in winners) "Winner" else null, modifier = Modifier.padding(end = 6.dp).size(18.dp))
                }
                Text(o.text, Modifier.weight(1f))
                Text("${o.votes.size}", Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelMedium)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "$total ${if (total == 1) "vote" else "votes"}${if (poll.closed) " · ended" else ""}",
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (!poll.closed && (m.from == s.me || s.admin)) TextButton(enabled = !busy, onClick = { run { TwSocial.closePoll(with, m.id) } }) { Text("End the poll") }
            winners.singleOrNull()?.let { w ->
                // the anime itself if it's in the library (its episodes have "Watch together" in the player), else a search
                TextButton(onClick = {
                    scope.launch {
                        val a = withContext(Dispatchers.IO) { AnimeDb.get(context).library().find { it.title.trim().equals(w.text, ignoreCase = true) } }
                        navigator.push(if (a != null) AnimeDetailsScreen(a.id) else AnimeGlobalSearchScreen(w.text))
                    }
                }) { Text("Open the winner") }
            }
        }
    }
}

/** A new poll: a question and 2 to 10 options. */
@Composable
internal fun NewPollDialog(with: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var question by remember { mutableStateOf("") }
    var options by remember { mutableStateOf(listOf("", "")) }
    var busy by remember { mutableStateOf(false) }
    val filled = options.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("New poll") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(question, { question = it.take(300) }, label = { Text("Question") }, placeholder = { Text("What do we watch tonight?") }, modifier = Modifier.fillMaxWidth())
                options.forEachIndexed { i, o ->
                    OutlinedTextField(
                        o,
                        { v ->
                            val next = options.toMutableList().also { it[i] = v.take(100) }
                            // always an empty one at the end
                            options = if (next.last().isNotBlank() && next.size < 10) next + "" else next
                        },
                        label = { Text("Option ${i + 1}") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    )
                }
                Text("Everyone here sees who voted for what.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        confirmButton = {
            TextButton(
                enabled = !busy && question.isNotBlank() && filled.size >= 2,
                onClick = {
                    busy = true
                    scope.launch {
                        runCatching { TwSocial.sendMessage(with, question.trim(), poll = filled) }
                            .onSuccess { onDismiss() }
                            .onFailure { context.toast(it.message ?: "Couldn't send") }
                        busy = false
                    }
                },
            ) { Text("Send") }
        },
    )
}
