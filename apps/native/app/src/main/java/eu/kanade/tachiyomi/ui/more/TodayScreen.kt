package eu.kanade.tachiyomi.ui.more

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.manga.components.MangaCover
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.ui.anime.AnimeCover
import eu.kanade.tachiyomi.ui.anime.AnimeDetailsScreen
import eu.kanade.tachiyomi.ui.anime.WhileOnScreen
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.manga.MangaScreen
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import tachiyomi.domain.history.interactor.GetHistory
import tachiyomi.domain.history.interactor.GetNextChapters
import tachiyomi.domain.updates.interactor.GetUpdates
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.screens.LoadingScreen
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.text.DateFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Date
import tachiyomi.domain.manga.model.MangaCover as MangaCoverData

/** Tachiyomi Web: where you stopped, what's new and what comes out today, on one page (as the website's Today). */
class TodayScreen : Screen() {

    private sealed interface To {
        data class Chapter(val manga: Long, val id: Long) : To
        data class Manga(val id: Long) : To
        data class Episode(val id: String) : To
        data class Anime(val id: String) : To
    }

    private class Item(val title: String, val sub: String, val at: Long, val to: To, val manga: MangaCoverData? = null, val anime: AnimeRec? = null)

    private class Today(val on: List<Item>, val fresh: List<Item>, val out: List<Item>)

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var today by remember { mutableStateOf<Today?>(null) }
        // again when you come back from reading
        WhileOnScreen({ scope.launch { today = load() } }, {})
        fun open(to: To) = when (to) {
            is To.Chapter -> context.startActivity(ReaderActivity.newIntent(context, to.manga, to.id))
            is To.Episode -> context.startActivity(AnimePlayerActivity.intent(context, to.id))
            is To.Manga -> navigator.push(MangaScreen(to.id))
            is To.Anime -> navigator.push(AnimeDetailsScreen(to.id))
        }
        Scaffold(
            topBar = {
                AppBar(
                    title = "Today",
                    subtitle = LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, d MMMM")),
                    navigateUp = navigator::pop,
                    scrollBehavior = it,
                )
            },
        ) { padding ->
            val t = today
            if (t == null) {
                LoadingScreen(Modifier.padding(padding))
                return@Scaffold
            }
            LazyColumn(Modifier.padding(padding), contentPadding = PaddingValues(bottom = 24.dp)) {
                section("Go on with", t.on, play = true, ::open)
                section("New since yesterday", t.fresh, play = false, ::open)
                section("Out today", t.out, play = false, ::open)
                if (t.on.isEmpty() && t.fresh.isEmpty() && t.out.isEmpty()) {
                    item {
                        Text(
                            "Nothing new today. Add a few series to your library and this fills up.",
                            Modifier.padding(24.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }

    private fun LazyListScope.section(title: String, list: List<Item>, play: Boolean, open: (To) -> Unit) {
        if (list.isEmpty()) return
        item(key = title) {
            Text(title, Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
        }
        items(list) { x ->
            Row(Modifier.fillMaxWidth().clickable { open(x.to) }.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                x.manga?.let { MangaCover.Book(data = it, modifier = Modifier.width(44.dp)) }
                x.anime?.let { AnimeCover(it.thumbnailUrl, it.source, Modifier.width(44.dp)) }
                Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                    Text(x.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(x.sub, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (play) Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            }
        }
    }

    private suspend fun load(): Today = withContext(Dispatchers.IO) {
        coroutineScope {
            val since = System.currentTimeMillis() - 24 * 3600_000L
            val db = AnimeLibrary.db

            val next = Injekt.get<GetNextChapters>()
            val manga = Injekt.get<GetHistory>().subscribe("").first().distinctBy { it.mangaId }.take(12).mapNotNull { h ->
                val c = next.await(h.mangaId, h.chapterId).firstOrNull() ?: return@mapNotNull null
                Item(h.title, c.name, h.readAt?.time ?: 0, To.Chapter(h.mangaId, c.id), manga = h.coverData)
            }
            val anime = AnimeLibrary.resume(db.history(), 4).map { (a, e, at) -> Item(a.title, AnimeLibrary.label(e), at, To.Episode(e.id), anime = a) }

            fun count(n: Int, what: String, one: String) = if (n == 1) one else "$n new ${what}s"
            val chapters = Injekt.get<GetUpdates>().await(read = false, after = since).groupBy { it.mangaId }.values.map { list ->
                val x = list.maxBy { it.dateFetch }
                Item(x.mangaTitle, count(list.size, "chapter", x.chapterName), x.dateFetch, To.Manga(x.mangaId), manga = x.coverData)
            }
            val episodes = db.library().mapNotNull { a ->
                // all of a show that was only just added is new, and isn't news
                val list = db.episodes(a.id).filter { !it.seen && it.dateFetch > since && it.dateFetch > a.dateAdded + 60_000 }
                val e = list.maxByOrNull { it.dateFetch } ?: return@mapNotNull null
                Item(a.title, count(list.size, "episode", AnimeLibrary.label(e)), e.dateFetch, To.Anime(a.id), anime = a)
            }

            val airing = withTimeoutOrNull(5000) { runCatching { TwAniList.airing() }.getOrNull() }.orEmpty()
            val now = System.currentTimeMillis()
            val out = AnimeCalendar.load(airing).filter { it.date == LocalDate.now() }.map { u ->
                val sub = u.airs?.let { "Episode ${it.episode} ${if (it.at > now) "airs" else "aired"} at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it.at))}" }
                    ?: "Probably a new episode"
                Item(u.anime.title, sub, u.airs?.at ?: Long.MAX_VALUE, To.Anime(u.anime.id), anime = u.anime)
            }
            Today((manga + anime).sortedByDescending { it.at }.take(4), (chapters + episodes).sortedByDescending { it.at }.take(12), out)
        }
    }
}
