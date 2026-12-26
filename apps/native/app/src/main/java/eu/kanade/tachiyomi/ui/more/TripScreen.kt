package eu.kanade.tachiyomi.ui.more

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.cash.sqldelight.async.coroutines.awaitAsList
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.manga.components.MangaCover
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwDays
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.anime.TwUpNext
import eu.kanade.tachiyomi.data.download.DownloadManager
import eu.kanade.tachiyomi.ui.download.DownloadQueueScreen
import eu.kanade.tachiyomi.util.system.toast
import exh.source.MERGED_SOURCE_ID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tachiyomi.data.Database
import tachiyomi.domain.chapter.model.Chapter
import tachiyomi.domain.history.interactor.GetNextChapters
import tachiyomi.domain.manga.interactor.GetManga
import tachiyomi.domain.manga.model.Manga
import tachiyomi.domain.manga.model.asMangaCover
import tachiyomi.domain.source.service.SourceManager
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.screens.LoadingScreen
import tachiyomi.source.local.isLocal
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.Date

private val TIMES = listOf(1 to "An hour", 2 to "2 hours", 4 to "4 hours", 8 to "8 hours", 14 to "A long flight")

/** until you've read a few chapters */
private const val USUAL = 5 * 60_000L
private const val MAX_SERIES = 12

/** Tachiyomi Web: enough chapters on this phone for a journey without a connection (the website's Ready for a trip). */
class TripScreen : Screen() {

    /** [chapters]: not read yet, in reading order; [each]: ms for one */
    private class Series(val manga: Manga, val why: String, val each: Long, val chapters: List<Chapter>)

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val downloads = remember { Injekt.get<DownloadManager>() }
        var list by remember { mutableStateOf<List<Series>?>(null) }
        var hours by rememberSaveable { mutableIntStateOf(2) }
        var out by remember { mutableStateOf(emptySet<Long>()) }
        var asked by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) { list = runCatching { load() }.getOrDefault(emptyList()) }
        Scaffold(topBar = { AppBar(title = "Ready for a trip", subtitle = "Chapters for when there's no connection", navigateUp = navigator::pop, scrollBehavior = it) }) { padding ->
            val all = list ?: return@Scaffold LoadingScreen(Modifier.padding(padding))
            val going = all.filter { it.manga.id !in out }
            val taking = remember(going, hours) {
                val n = TwDays.fillTrip(going.map { it.each to it.chapters.size }, hours * 3600_000L)
                going.mapIndexed { i, x -> x to x.chapters.take(n[i]) }.filter { it.second.isNotEmpty() }
            }
            val missing = remember(taking) {
                taking.map { (x, chapters) -> x to chapters.filter { !downloads.isChapterDownloaded(it.name, it.scanlator, it.url, x.manga.ogTitle, x.manga.source) } }
            }
            val count = taking.sumOf { it.second.size }
            val toGet = missing.sumOf { it.second.size }
            val minutes = taking.sumOf { (x, c) -> x.each * c.size } / 60_000
            LazyColumn(contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 24.dp)) {
                item {
                    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("How long are you away?", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TIMES.forEach { (n, label) ->
                                FilterChip(n == hours, onClick = {
                                    hours = n
                                    asked = false
                                }, label = { Text(label) })
                            }
                        }
                        if (all.isEmpty()) {
                            Text("Read something first, or put series in Up next: those are taken along.")
                        } else {
                            Text(
                                "$count chapter${if (count == 1) "" else "s"}, about " + if (minutes < 60) "$minutes minutes" else "%.${if (minutes < 600) 1 else 0}f hours".format(minutes / 60.0).replace(".0 ", " "),
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Text(
                                if (toGet > 0) "${count - toGet} already on this phone, $toGet to download" else "All on this phone already: have a good trip",
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Button(enabled = toGet > 0 && !asked, modifier = Modifier.fillMaxWidth(), onClick = {
                                missing.forEach { (x, chapters) -> if (chapters.isNotEmpty()) downloads.downloadChapters(x.manga, chapters) }
                                asked = true
                                context.toast("Queued $toGet chapter${if (toGet == 1) "" else "s"}")
                            }) { Text(if (asked) "Downloading" else if (toGet > 0) "Download $toGet" else "Nothing to download") }
                            if (asked) TextButton(onClick = { navigator.push(DownloadQueueScreen) }, modifier = Modifier.fillMaxWidth()) { Text("See the queue") }
                        }
                    }
                }
                items(all, key = { it.manga.id }) { x ->
                    val n = taking.find { it.first === x }?.second?.size ?: 0
                    fun flip() {
                        out = if (x.manga.id in out) out - x.manga.id else out + x.manga.id
                        asked = false
                    }
                    Row(Modifier.fillMaxWidth().clickable { flip() }.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        MangaCover.Book(data = x.manga.asMangaCover(), modifier = Modifier.width(44.dp))
                        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                            Text(x.manga.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${if (n == 0) "None" else "$n chapter${if (n == 1) "" else "s"}"} · ${x.why}",
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Checkbox(checked = x.manga.id !in out, onCheckedChange = { flip() })
                    }
                }
            }
        }
    }

    /** What you want to read next and what you read last, with what's left of each. */
    private suspend fun load(): List<Series> = withContext(Dispatchers.IO) {
        val getManga = Injekt.get<GetManga>()
        val getNext = Injekt.get<GetNextChapters>()
        val history = Injekt.get<Database>().historyQueries.getReadBetween(Date(1), Date(Long.MAX_VALUE)).awaitAsList().sortedByDescending { it.last_read!!.time }
        val real = history.filter { it.time_read > 20_000 }.take(300)
        val whole = real.map { it.time_read }
        if (AnimeSync.enabled) runCatching { TwUpNext.load() }
        val ids = LinkedHashMap<Long, String>()
        for (x in TwUpNext.items.value) if (x.series.kind == "manga") getManga.await(x.series.url, x.series.sourceId.toLong())?.let { ids[it.id] = "Up next" }
        for (h in history) {
            if (ids.size >= MAX_SERIES) break
            ids.putIfAbsent(h.manga_id, "You read it lately")
        }
        val shown = TwNsfw.now()
        val sources = Injekt.get<SourceManager>()
        ids.mapNotNull { (id, why) ->
            // without its extension there is nothing to download with
            val m = getManga.await(id)?.takeIf { sources.get(it.source) != null && it.favorite && !it.isLocal() && it.source != MERGED_SOURCE_ID && shown.manga(it.id, it.source) } ?: return@mapNotNull null
            val chapters = getNext.await(id, onlyUnread = false)
            // from where you are, each number once when several groups translated it
            val left = chapters.drop(chapters.indexOfLast { it.read } + 1).distinctBy { if (it.isRecognizedNumber) it.chapterNumber else -1.0 - it.id }
            if (left.isEmpty()) null else Series(m, why, TwDays.pace(real.filter { it.manga_id == id }.map { it.time_read }, whole).takeIf { it > 0 } ?: USUAL, left)
        }
    }
}
