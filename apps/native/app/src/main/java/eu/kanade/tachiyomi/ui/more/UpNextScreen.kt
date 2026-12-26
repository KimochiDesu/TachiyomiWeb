package eu.kanade.tachiyomi.ui.more

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.data.anime.TwUpNext
import eu.kanade.tachiyomi.ui.anime.SeriesCover
import eu.kanade.tachiyomi.ui.anime.openSeries
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.launch
import tachiyomi.presentation.core.components.material.Scaffold

/** Tachiyomi Web: what you want to read or watch next, in your own order (the website's More → Up next). */
class UpNextScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val items by TwUpNext.items.collectAsState()
        var busy by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) { runCatching { TwUpNext.load() }.onFailure { context.toast(it.message) } }
        fun put(vararg moves: Pair<TwSocial.Series, Long>) {
            busy = true
            scope.launch {
                runCatching { moves.forEach { (s, place) -> TwUpNext.put(s.kind, s.sourceId, s.url, place) } }.onFailure { context.toast(it.message) }
                busy = false
            }
        }
        Scaffold(topBar = { AppBar(title = "Up next", navigateUp = navigator::pop, scrollBehavior = it) }) { padding ->
            LazyColumn(contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 24.dp)) {
                if (items.isEmpty()) item { Muted("Nothing here yet. On the page of a series in your library: the menu, then Add to Up next.") }
                itemsIndexed(items, key = { _, x -> "${x.series.kind} ${x.series.sourceId} ${x.series.url}" }) { i, x ->
                    val s = x.series
                    // two of the same moment would stay where they are
                    fun swap(other: TwUpNext.Item) = put(s to other.place, other.series to if (x.place == other.place) x.place + 1 else x.place)
                    Row(
                        Modifier.animateItem().fillMaxWidth()
                            .clickable { scope.launch { runCatching { openSeries(navigator, context, s) }.onFailure { context.toast(it.message) } } }
                            .padding(start = 16.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        SeriesCover(s, Modifier.width(44.dp))
                        Column(Modifier.weight(1f).padding(start = 14.dp)) {
                            Text(s.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(if (s.kind == "anime") "Anime" else "Manga", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        IconButton(enabled = !busy && i > 0, onClick = { swap(items[i - 1]) }) { Icon(Icons.Outlined.KeyboardArrowUp, contentDescription = "Move ${s.title} up") }
                        IconButton(enabled = !busy && i < items.lastIndex, onClick = { swap(items[i + 1]) }) { Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = "Move ${s.title} down") }
                        IconButton(enabled = !busy, onClick = { put(s to 0L) }) { Icon(Icons.Outlined.Close, contentDescription = "Take ${s.title} off") }
                    }
                }
            }
        }
    }
}
