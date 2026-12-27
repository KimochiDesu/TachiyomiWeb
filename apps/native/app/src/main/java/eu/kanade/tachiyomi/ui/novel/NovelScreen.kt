package eu.kanade.tachiyomi.ui.novel

import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.FormatListNumbered
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material.icons.outlined.SkipPrevious
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import eu.kanade.presentation.components.AdaptiveSheet
import eu.kanade.presentation.components.AppBar
import eu.kanade.tachiyomi.data.database.models.Chapter
import eu.kanade.tachiyomi.data.novel.NovelText
import eu.kanade.tachiyomi.data.novel.TwNovels
import eu.kanade.tachiyomi.ui.reader.setting.ReaderPreferences
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import tachiyomi.core.common.preference.toggle
import tachiyomi.domain.manga.model.Manga
import tachiyomi.presentation.core.components.CheckboxItem
import tachiyomi.presentation.core.components.HeadingItem
import tachiyomi.presentation.core.components.SliderItem
import tachiyomi.presentation.core.util.collectAsState

/** The same five as on the website (src/screens/novel.css); null: the app's own colors. */
private val THEMES = listOf(
    Triple("app", "The app's", null),
    Triple("white", "White", Color(0xFFFFFFFF) to Color(0xFF1B1B1F)),
    Triple("paper", "Paper", Color(0xFFF3E7CF) to Color(0xFF40331F)),
    Triple("gray", "Gray", Color(0xFF26282C) to Color(0xFFD3D5DA)),
    Triple("black", "Black", Color(0xFF000000) to Color(0xFFC4C4C4)),
)

/** The part of the chapter (0..1) at the top of the screen and at its bottom; the first item is the title. */
private fun LazyListState.span(places: NovelPlaces, blocks: Int): Pair<Float, Float>? {
    val info = layoutInfo
    val first = info.visibleItemsInfo.firstOrNull() ?: return null
    val last = info.visibleItemsInfo.last()
    fun at(index: Int, y: Int, size: Int) = when {
        index < 1 -> 0f
        index > blocks -> 1f
        else -> places.at(index - 1, y.toFloat() / size.coerceAtLeast(1))
    }
    return at(first.index, info.viewportStartOffset - first.offset, first.size) to at(last.index, info.viewportEndOffset - last.offset, last.size)
}

@Composable
fun NovelScreen(
    manga: Manga?,
    chapter: Chapter?,
    text: NovelText?,
    startAt: Int,
    previous: Chapter?,
    next: Chapter?,
    loadingOther: Boolean,
    menu: Boolean,
    bookmarked: Boolean,
    prefs: ReaderPreferences,
    onPercent: (Int) -> Unit,
    onSettled: () -> Unit,
    onTap: () -> Unit,
    onBack: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onBookmark: () -> Unit,
    onChapters: () -> Unit,
    onSettings: () -> Unit,
    onOtherSource: (() -> Unit)?,
    onWebView: (() -> Unit)?,
) {
    val theme by prefs.novelTheme.collectAsState()
    val (paper, ink) = THEMES.find { it.first == theme }?.third ?: (MaterialTheme.colorScheme.surface to MaterialTheme.colorScheme.onSurface)
    var speaking by remember { mutableStateOf(false) }

    Box(Modifier.fillMaxSize().background(paper)) {
        if (chapter == null || text == null) {
            CircularProgressIndicator(Modifier.align(Alignment.Center))
            return@Box
        }
        val blocks = remember(text) { novelBlocks(text.html, text.webUrl) }
        val places = remember(blocks) { NovelPlaces(blocks) }
        val list = remember(text) { LazyListState() }
        var placed by remember(text) { mutableStateOf(false) }
        val percent by remember(text) { derivedStateOf { list.span(places, blocks.size)?.let { NovelPlaces.percent(it.first, it.second) } ?: 0 } }
        val scope = rememberCoroutineScope()

        /** Scrolls to a percent, as [NovelPlaces.percent] counts it. */
        suspend fun goTo(target: Int) {
            if (target >= 100) return list.scrollToItem(blocks.size + 1)
            val (top, bottom) = snapshotFlow { list.span(places, blocks.size) }.first { it != null }!!
            val (block, part) = places.find(target / 100f * (1 - (bottom - top)))
            list.scrollToItem(block + 1)
            val size = list.layoutInfo.visibleItemsInfo.find { it.index == block + 1 }?.size ?: return
            list.scrollToItem(block + 1, (size * part).toInt())
        }

        LaunchedEffect(text) {
            if (startAt in 1..99) goTo(startAt)
            placed = true
            snapshotFlow { percent }.distinctUntilChanged().collectLatest {
                onPercent(it)
                // only where the reader stays a moment
                delay(300)
                onSettled()
            }
        }

        val voice = rememberNovelVoice(prefs)
        val current by rememberUpdatedState(onNext)
        LaunchedEffect(text, speaking) {
            if (!speaking) return@LaunchedEffect voice.stop()
            snapshotFlow { placed }.first { it }
            var i = (list.firstVisibleItemIndex - 1).coerceAtLeast(0)
            while (i < blocks.size) {
                (blocks[i] as? NovelBlock.Words)?.let {
                    voice.block = i
                    if (list.layoutInfo.visibleItemsInfo.none { v -> v.index == i + 1 && v.offset + v.size <= list.layoutInfo.viewportEndOffset }) list.animateScrollToItem(i + 1)
                    if (!voice.say(it.text.text)) {
                        speaking = false
                        return@LaunchedEffect
                    }
                }
                i++
            }
            voice.block = -1
            list.scrollToItem(blocks.size + 1)
            if (next != null) current() else speaking = false
        }
        val view = LocalView.current
        DisposableEffect(speaking) {
            if (speaking) view.keepScreenOn = true
            onDispose { view.keepScreenOn = false }
        }

        NovelPage(manga, chapter, text.pictures, blocks, list, ink, prefs, next, loadingOther, if (speaking) voice.block else -1, onTap, onNext)

        AnimatedVisibility(menu, Modifier.align(Alignment.TopCenter), enter = fadeIn(), exit = fadeOut()) {
            AppBar(
                title = manga?.title,
                subtitle = chapter.name,
                navigateUp = onBack,
                actions = {
                    IconButton(onClick = onBookmark) {
                        Icon(if (bookmarked) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, if (bookmarked) "Remove the bookmark" else "Bookmark this chapter")
                    }
                    if (onWebView != null) IconButton(onClick = onWebView) { Icon(Icons.Outlined.Public, "Open in WebView") }
                },
            )
        }
        AnimatedVisibility(menu, Modifier.align(Alignment.BottomCenter), enter = fadeIn(), exit = fadeOut()) {
            Surface(tonalElevation = 3.dp) {
                Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 8.dp, vertical = 4.dp)) {
                    var dragged by remember(text) { mutableFloatStateOf(-1f) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = onPrevious, enabled = previous != null && !loadingOther) { Icon(Icons.Outlined.SkipPrevious, "Previous chapter") }
                        Text("${if (dragged >= 0) dragged.toInt() else percent}%", Modifier.widthIn(min = 40.dp), textAlign = TextAlign.Center)
                        Slider(
                            value = if (dragged >= 0) dragged else percent.toFloat(),
                            onValueChange = { dragged = it },
                            onValueChangeFinished = {
                                val to = dragged.toInt()
                                scope.launch {
                                    goTo(to)
                                    dragged = -1f
                                }
                            },
                            valueRange = 0f..100f,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(onClick = onNext, enabled = next != null && !loadingOther) { Icon(Icons.Outlined.SkipNext, "Next chapter") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        IconButton(onClick = { speaking = !speaking }) {
                            Icon(if (speaking) Icons.Outlined.Stop else Icons.AutoMirrored.Outlined.VolumeUp, if (speaking) "Stop reading aloud" else "Read aloud")
                        }
                        IconButton(onClick = onChapters) { Icon(Icons.Outlined.FormatListNumbered, "Chapters") }
                        if (onOtherSource != null) IconButton(onClick = onOtherSource) { Icon(Icons.Outlined.SwapHoriz, "Find on another source") }
                        IconButton(onClick = onSettings) { Icon(Icons.Outlined.Settings, "Text settings") }
                    }
                }
            }
        }
        if (!menu) {
            val show by prefs.showPageNumber.collectAsState()
            if (show) Text("$percent%", Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(4.dp).background(paper.copy(alpha = 0.85f), MaterialTheme.shapes.small).padding(horizontal = 6.dp), color = ink.copy(alpha = 0.6f), style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
private fun NovelPage(
    manga: Manga?,
    chapter: Chapter,
    pictures: Map<String, ByteArray>,
    blocks: List<NovelBlock>,
    list: LazyListState,
    ink: Color,
    prefs: ReaderPreferences,
    next: Chapter?,
    loadingOther: Boolean,
    spoken: Int,
    onTap: () -> Unit,
    onNext: () -> Unit,
) {
    val size by prefs.novelSize.collectAsState()
    val line by prefs.novelLine.collectAsState()
    val margin by prefs.novelMargin.collectAsState()
    val serif by prefs.novelSerif.collectAsState()
    val justify by prefs.novelJustify.collectAsState()
    val style = TextStyle(
        color = ink,
        fontSize = size.sp,
        lineHeight = (size * line / 10f).sp,
        fontFamily = if (serif) FontFamily.Serif else FontFamily.SansSerif,
        textAlign = if (justify) TextAlign.Justify else TextAlign.Start,
        hyphens = if (justify) Hyphens.Auto else Hyphens.None,
    )
    val big = style.copy(fontSize = (size * 1.3f).sp, lineHeight = (size * 1.7f).sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Start)
    val context = LocalContext.current
    val tap by rememberUpdatedState(onTap)

    SelectionContainer(Modifier.pointerInput(Unit) { detectTapGestures { tap() } }) {
        LazyColumn(
            state = list,
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            contentPadding = PaddingValues(horizontal = margin.dp, vertical = 48.dp),
        ) {
            val wide = Modifier.widthIn(max = 720.dp).fillMaxWidth()
            item { Text(chapter.name, wide.padding(bottom = 24.dp), style = big) }
            itemsIndexed(blocks) { i, block ->
                when (block) {
                    is NovelBlock.Words -> Text(
                        block.text,
                        wide.then(if (i == spoken) Modifier.background(ink.copy(alpha = 0.12f)) else Modifier).padding(bottom = (size * 0.9f).dp),
                        style = if (block.heading) style.copy(fontSize = (size * 1.15f).sp, fontWeight = FontWeight.SemiBold) else style,
                    )
                    is NovelBlock.Picture -> AsyncImage(
                        model = pictures[block.url] ?: remember(block) {
                            val r = TwNovels.picture(manga?.source ?: 0, block.url)
                            ImageRequest.Builder(context).data(r.url.toString())
                                .httpHeaders(NetworkHeaders.Builder().set("X-API-Token", r.header("X-API-Token").orEmpty()).build())
                                .build()
                        },
                        contentDescription = null,
                        modifier = wide.padding(bottom = 16.dp),
                    )
                    NovelBlock.Line -> HorizontalDivider(wide.padding(vertical = 16.dp), color = ink.copy(alpha = 0.3f))
                }
            }
            item {
                Column(wide.padding(top = 40.dp, bottom = 80.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (next == null) {
                        Text("That's the last chapter", color = ink)
                    } else {
                        Text(next.name, color = ink, textAlign = TextAlign.Center)
                        Button(onClick = onNext, enabled = !loadingOther) { Text("Next chapter") }
                    }
                }
            }
        }
    }
}

/** The phone's voice, one paragraph at a time. */
private class NovelVoice(private val prefs: ReaderPreferences, private val context: android.content.Context) {
    var block by mutableStateOf(-1)
    private var ready: Boolean? by mutableStateOf(null)
    private val done = kotlinx.coroutines.channels.Channel<Boolean>(kotlinx.coroutines.channels.Channel.CONFLATED)
    private var started = false
    private val tts by lazy {
        started = true
        TextToSpeech(context) { ready = it == TextToSpeech.SUCCESS }.apply {
            setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) {
                    if (id == LAST) done.trySend(true)
                }

                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) {
                    done.trySend(false)
                }
            })
        }
    }

    /** Speaks [text] to its end; false when the phone can't. */
    suspend fun say(text: String): Boolean {
        val voice = tts
        if (!snapshotFlow { ready }.first { it != null }!!) {
            context.toast("This phone has no voice to read with")
            return false
        }
        while (done.tryReceive().isSuccess) Unit
        voice.setSpeechRate(prefs.novelVoiceSpeed.get() / 10f)
        val parts = text.chunked(TextToSpeech.getMaxSpeechInputLength() - 1)
        parts.forEachIndexed { i, p ->
            voice.speak(p, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, if (i == parts.lastIndex) LAST else "part")
        }
        return done.receive().also { if (!it) context.toast("The phone's voice stopped") }
    }

    fun stop() {
        if (started) tts.stop()
        block = -1
    }

    fun close() {
        if (started) tts.shutdown()
    }

    private companion object {
        const val LAST = "last"
    }
}

@Composable
private fun rememberNovelVoice(prefs: ReaderPreferences): NovelVoice {
    val context = LocalContext.current
    val voice = remember { NovelVoice(prefs, context) }
    DisposableEffect(Unit) { onDispose(voice::close) }
    return voice
}

@Composable
fun NovelSettingsSheet(prefs: ReaderPreferences, onDismiss: () -> Unit) {
    val theme by prefs.novelTheme.collectAsState()
    val size by prefs.novelSize.collectAsState()
    val line by prefs.novelLine.collectAsState()
    val margin by prefs.novelMargin.collectAsState()
    val speed by prefs.novelVoiceSpeed.collectAsState()
    AdaptiveSheet(onDismissRequest = onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) {
            HeadingItem("Colors")
            androidx.compose.foundation.layout.FlowRow(Modifier.padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                THEMES.forEach { (key, label) -> FilterChip(theme == key, { prefs.novelTheme.set(key) }, { Text(label) }) }
            }
            HeadingItem("Text")
            SliderItem(size, 12..32, "Size", prefs.novelSize::set)
            SliderItem(line, 12..26, "Space between lines", prefs.novelLine::set, valueString = "${line / 10f}")
            SliderItem(margin, 0..64, "Space at the sides", prefs.novelMargin::set)
            CheckboxItem("Book letters (serif)", prefs.novelSerif)
            CheckboxItem("Straight right edge (justified)", prefs.novelJustify)
            HeadingItem("Read aloud")
            SliderItem(speed, 5..30, "Speed", prefs.novelVoiceSpeed::set, valueString = "${speed / 10f}×")
            HeadingItem("Screen")
            CheckboxItem("Show how far you are", prefs.showPageNumber)
        }
    }
}
