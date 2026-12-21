package eu.kanade.tachiyomi.ui.anime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.kanade.presentation.manga.components.MangaCover
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.EpisodeRec
import eu.kanade.tachiyomi.data.anime.TwSwitchSource
import eu.kanade.tachiyomi.data.anime.TwSwitchSource.Check
import eu.kanade.tachiyomi.data.anime.TwSwitchSource.Found
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import tachiyomi.domain.chapter.model.Chapter
import tachiyomi.domain.manga.interactor.GetManga
import tachiyomi.domain.manga.model.Manga
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import tachiyomi.domain.manga.model.MangaCover as MangaCoverData

/** "Find on another source" for a chapter. [canMove]: its library entry may go there for good. [onOpen] gets the manga there and the chapter (null: it hasn't got it). */
@Composable
fun SwitchMangaSourceDialog(
    chapterId: Long,
    reason: String?,
    canMove: Boolean,
    onDismiss: () -> Unit,
    onOpen: (mangaId: Long, chapterId: Long?, source: String) -> Unit,
) {
    val context = LocalContext.current
    var found by remember { mutableStateOf<Pair<Manga, Chapter>?>(null) }
    LaunchedEffect(chapterId) {
        found = withContext(Dispatchers.IO) {
            val c = Injekt.get<tachiyomi.domain.chapter.repository.ChapterRepository>().getChapterById(chapterId) ?: return@withContext null
            Injekt.get<GetManga>().await(c.mangaId)?.let { it to c }
        }
        if (found == null) {
            context.toast("This chapter isn't in the list any more")
            onDismiss()
        }
    }
    val (manga, chapter) = found ?: return
    val label = if (chapter.chapterNumber >= 0) "Chapter ${numberText(chapter.chapterNumber)}" else chapter.name.ifBlank { "The chapter" }
    SwitchDialog(
        anime = false,
        title = manga.title,
        number = chapter.chapterNumber,
        label = label,
        reason = reason,
        canMove = canMove && manga.favorite,
        searches = {
            val titles = listOf(manga.title, manga.ogTitle).filter { it.isNotBlank() }.distinct()
            TwSwitchSource.mangaSources(manga.source).map { s -> suspend { TwSwitchSource.search(s, titles) } }
        },
        onDismiss = onDismiss,
    ) { f, move ->
        val (id, target) = TwSwitchSource.openManga(manga, chapter, f, move)
        onOpen(id, target, f.sourceName)
    }
}

/** As [SwitchMangaSourceDialog], for an episode. */
@Composable
fun SwitchAnimeSourceDialog(anime: AnimeRec, episode: EpisodeRec, reason: String?, onDismiss: () -> Unit, onOpen: (AnimeRec, EpisodeRec?, source: String) -> Unit) {
    SwitchDialog(
        anime = true,
        title = anime.title,
        number = episode.episodeNumber,
        label = if (episode.episodeNumber >= 0) "Episode ${numberText(episode.episodeNumber)}" else episode.name.ifBlank { "The episode" },
        reason = reason,
        canMove = anime.favorite == 1,
        searches = { TwSwitchSource.animeSources(anime.source).map { s -> suspend { TwSwitchSource.searchAnime(s.id, listOf(anime.title)) } } },
        onDismiss = onDismiss,
    ) { f, move ->
        val (a, e) = TwSwitchSource.openAnime(anime, episode, f, move)
        onOpen(a, e, f.sourceName)
    }
}

private fun numberText(n: Double) = if (n % 1.0 == 0.0) n.toLong().toString() else "%.3f".format(java.util.Locale.US, n).trimEnd('0')

@Composable
private fun SwitchDialog(
    anime: Boolean,
    title: String,
    number: Double,
    label: String,
    reason: String?,
    canMove: Boolean,
    searches: suspend () -> List<suspend () -> Found?>,
    onDismiss: () -> Unit,
    onPick: suspend (Found, move: Boolean) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val list = remember { mutableStateListOf<Found>() }
    var total by remember { mutableIntStateOf(-1) }
    var done by remember { mutableIntStateOf(0) }
    var picked by remember { mutableStateOf<Found?>(null) }
    var busy by remember { mutableStateOf(false) }
    val what = if (anime) "episode" else "chapter"
    val there = if (anime) "Watch there" else "Read there"

    LaunchedEffect(Unit) {
        val all = withContext(Dispatchers.IO) { searches() }
        total = all.size
        val searching = Semaphore(3)
        val checking = Semaphore(2)
        all.forEach { search ->
            launch {
                // a source that fails or doesn't answer is left out
                val f = searching.withPermit {
                    try {
                        search()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Throwable) {
                        null
                    }
                }
                done++
                if (f != null) {
                    list += f
                    checking.withPermit { TwSwitchSource.check(f, number) }
                }
            }
        }
    }

    fun go(f: Found, move: Boolean) {
        busy = true
        scope.launch {
            try {
                onPick(f, move)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                context.toast(e.message ?: "Couldn't open it there")
                busy = false
            }
        }
    }

    val p = picked
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Find on another source") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (p != null) {
                    FoundRow(p, anime, "", null)
                    if (busy) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                            Text("Opening it on ${p.sourceName}…")
                        }
                    } else {
                        Small("$there opens it on ${p.sourceName} this time; your library entry stays where it is.")
                        if (canMove) {
                            Small("Switch for good moves the library entry to ${p.sourceName}, with what you ${if (anime) "watched" else "read"} and its categories (as Migrate does).")
                        }
                    }
                    return@Column
                }
                if (!reason.isNullOrBlank()) Small("$label didn't load: ${reason.take(200)}")
                Small("Looking for “$title” on your other sources${if (number >= 0) ", and whether they have ${label.lowercase()}" else ""}.")
                when {
                    total == 0 -> Text("There are no other ${if (anime) "anime" else "manga"} sources installed.")
                    total < 0 || done < total -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Small(if (total < 0) "Starting…" else "Searched $done of $total sources")
                    }
                    list.isEmpty() -> Text("None of your other sources have it. You can install more in Browse → Extensions.")
                }
                // those that have it first, then the ones still being checked
                val ordered = list.sortedWith(
                    compareBy<Found>(
                        {
                            when (it.check) {
                                Check.YES -> 0
                                Check.CHECKING -> 1
                                Check.FAILED -> 2
                                Check.NO -> 3
                            }
                        },
                        { !it.exact },
                        { it.sourceName.lowercase() },
                    ),
                )
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(ordered, key = { it.key }) { f ->
                        val status = when (f.check) {
                            Check.CHECKING -> "checking…"
                            Check.YES -> if (number >= 0) "has ${label.lowercase()}" else "has ${what}s"
                            Check.NO -> f.newest?.let {
                                // past the wanted one: it's a gap there, not a source that's behind
                                if (it > number) "doesn't have ${label.lowercase()}" else "up to $what ${numberText(it)}"
                            } ?: "no ${what}s"
                            Check.FAILED -> "couldn't check"
                        }
                        FoundRow(f, anime, status) { picked = f }
                    }
                }
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = { if (p != null) picked = null else onDismiss() }) { Text(if (p != null) "Back" else "Close") }
        },
        confirmButton = {
            if (p != null) {
                Row {
                    if (canMove) TextButton(enabled = !busy, onClick = { go(p, true) }) { Text("Switch for good") }
                    TextButton(enabled = !busy, onClick = { go(p, false) }) { Text(there) }
                }
            }
        },
    )
}

@Composable
private fun Small(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun FoundRow(f: Found, anime: Boolean, status: String, onClick: (() -> Unit)?) {
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .alpha(if (f.check == Check.NO && onClick != null) 0.6f else 1f).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (anime) {
            AnimeCover(f.cover, f.sourceId, Modifier.width(44.dp))
        } else {
            MangaCover.Book(data = MangaCoverData(-1L, f.sourceId, false, f.cover, 0L), modifier = Modifier.width(44.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(f.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                listOfNotNull(f.sourceName, "similar title".takeIf { !f.exact }, status.ifEmpty { null }).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = if (f.check == Check.YES && onClick != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
