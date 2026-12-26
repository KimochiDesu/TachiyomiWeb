package eu.kanade.tachiyomi.ui.more

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.more.settings.widget.SwitchPreferenceWidget
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.TwFollows
import eu.kanade.tachiyomi.ui.anime.EntryRow
import eu.kanade.tachiyomi.ui.anime.FollowButton
import eu.kanade.tachiyomi.ui.anime.rememberInLibrary
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.launch
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.screens.LoadingScreen

@Composable
internal fun Muted(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

private const val FRESH = 60 * 86_400_000L

/** Tachiyomi Web: the authors you follow and their works, the new ones first (the website's More → Authors you follow). */
class AuthorsScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val list by TwFollows.authors.collectAsState()
        val mine = rememberInLibrary()
        var error by remember { mutableStateOf<String?>(null) }
        var open by remember { mutableStateOf(emptySet<String>()) }
        LaunchedEffect(Unit) { runCatching { TwFollows.loadAuthors() }.onFailure { error = it.message } }
        Scaffold(topBar = { AppBar(title = "Authors you follow", navigateUp = navigator::pop, scrollBehavior = it) }) { padding ->
            val authors = list
            when {
                authors == null -> error?.let { Muted(it, Modifier.padding(padding)) } ?: LoadingScreen(Modifier.padding(padding))
                authors.isEmpty() -> Muted("You don't follow anyone yet. Tap More by the author on a manga's page, then Follow: you're told when something new of theirs comes out.", Modifier.padding(padding))
                else -> LazyColumn(contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 24.dp)) {
                    authors.forEach { a ->
                        item(key = a.name) {
                            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                                Text(a.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                                FollowButton(a.name, a.title.orEmpty())
                            }
                            if (a.works.isEmpty()) Muted("AniList is being asked. Their works show up here in a moment.")
                        }
                        val works = a.works.sortedByDescending { it.fresh }
                        val all = a.name in open
                        items(if (all) works else works.take(3), key = { "${a.name} ${it.id}" }) { w ->
                            val fresh = System.currentTimeMillis() - w.fresh < FRESH
                            EntryRow(w, listOfNotNull(w.formatName, w.year.takeIf { it > 0 }?.toString() ?: "No date yet").joinToString(" · "), mine.has(w), lead = "New".takeIf { fresh }) { mine.open(navigator, w) }
                        }
                        if (works.size > 3 && !all) item(key = "${a.name} all") { TextButton(onClick = { open = open + a.name }) { Text("All ${works.size}") } }
                    }
                }
            }
        }
    }
}

/** Tachiyomi Web: what follows the things you finished, and the anime made of the manga you read (the website's Sequels). */
class SequelsScreen(private val adapted: Boolean = false) : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val mine = rememberInLibrary()
        var anime by rememberSaveable { mutableStateOf(adapted) }
        var data by remember { mutableStateOf<TwFollows.Sequels?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(Unit) { runCatching { TwFollows.sequels() }.onSuccess { data = it }.onFailure { error = it.message } }
        Scaffold(topBar = { AppBar(title = "Sequels and anime", navigateUp = navigator::pop, scrollBehavior = it) }) { padding ->
            val s = data
            if (s == null) {
                error?.let { Muted(it, Modifier.padding(padding)) } ?: LoadingScreen(Modifier.padding(padding))
                return@Scaffold
            }
            val items = s.items.filter { (it.about == "Anime") == anime }
            LazyColumn(contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 24.dp)) {
                item {
                    Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(!anime, { anime = false }, { Text("Sequels") })
                        FilterChip(anime, { anime = true }, { Text("Anime of your manga") })
                    }
                    SwitchPreferenceWidget(
                        title = "Tell me about new ones",
                        subtitle = "When something you finished gets a new season, sequel, side story or spin-off, or a manga you read gets an anime",
                        checked = s.alerts,
                        onCheckedChanged = { on -> scope.launch { runCatching { TwFollows.sequels(on) }.onSuccess { data = it }.onFailure { context.toast(it.message) } } },
                    )
                    when {
                        s.off -> Muted("The people who run this server turned these lookups off.")
                        s.checked < s.finished -> Muted("Looked up ${s.checked} of the ${s.finished} series you finished; the rest follow by themselves.")
                        items.isEmpty() -> Muted(if (anime) "None of the manga you read has an anime you don't have yet." else "Nothing follows what you finished that you don't have yet.")
                    }
                }
                items(items, key = { "${it.entry.id} ${it.of}" }) { x ->
                    val status = when (x.status) {
                        "NOT_YET_RELEASED" -> "Not out yet"
                        "RELEASING" -> "Ongoing"
                        "FINISHED" -> "Finished"
                        "HIATUS" -> "On hiatus"
                        else -> null
                    }
                    EntryRow(x.entry, listOfNotNull("${x.about} of ${x.of}", x.entry.year.takeIf { it > 0 }, status).joinToString(" · "), mine.has(x.entry)) { mine.open(navigator, x.entry) }
                }
            }
        }
    }
}
