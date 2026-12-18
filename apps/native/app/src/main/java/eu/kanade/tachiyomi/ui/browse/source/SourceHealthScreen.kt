package eu.kanade.tachiyomi.ui.browse.source

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Error
import androidx.compose.material.icons.outlined.HelpOutline
import androidx.compose.material.icons.outlined.HourglassTop
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.domain.source.service.SourcePreferences
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.source.online.HttpSource
import eu.kanade.tachiyomi.ui.browse.migration.manga.MigrateMangaScreen
import eu.kanade.tachiyomi.ui.browse.source.browse.BrowseSourceScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import tachiyomi.domain.manga.interactor.GetFavorites
import tachiyomi.domain.source.service.SourceManager
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: Source health, as on the website (Browse → Sources → Source health). Opens each enabled source's
 * first page (Latest when it has one, which sources cache less) and times it: working, slow, or not working. A
 * source that doesn't work and has entries in your library can have them migrated from here.
 */
class SourceHealthScreen : Screen() {

    // kept while the screen is open, so coming back from a source or Migrate doesn't check everything again
    @Transient private val results = mutableStateMapOf<Long, Result>()

    @Transient private var checked = -1

    private sealed interface Result {
        data object Checking : Result
        data class Ok(val ms: Long, val count: Int, val slow: Boolean) : Result
        data class Failed(val ms: Long, val error: String) : Result

        /** the source doesn't list its entries this way (some of TachiyomiSY's built-in ones): not a failure */
        data object Unchecked : Result
    }

    private companion object {
        const val SLOW_MS = 8000L
        const val TIMEOUT_MS = 30_000L
        const val AT_ONCE = 3
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val sources = remember {
            val prefs = Injekt.get<SourcePreferences>()
            val langs = prefs.enabledLanguages.get()
            val disabled = prefs.disabledSources.get()
            Injekt.get<SourceManager>().getOnlineSources()
                // not merged entries (TachiyomiSY's, not a site)
                .filter { it.lang in langs && it.id.toString() !in disabled && it.id != exh.source.MERGED_SOURCE_ID }
                .sortedBy { it.name.lowercase() }
        }
        var inLibrary by remember { mutableStateOf<Map<Long, Int>>(emptyMap()) }
        var round by remember { mutableIntStateOf(checked.coerceAtLeast(0)) }
        LaunchedEffect(Unit) {
            inLibrary = withContext(Dispatchers.IO) { Injekt.get<GetFavorites>().await().groupingBy { it.source }.eachCount() }
        }
        LaunchedEffect(round) {
            // done already (this round, every source answered)
            if (checked == round && sources.all { results[it.id].let { r -> r != null && r !is Result.Checking } }) return@LaunchedEffect
            checked = round
            sources.forEach { results[it.id] = Result.Checking }
            val gate = Semaphore(AT_ONCE)
            withContext(Dispatchers.IO) {
                sources.map { s -> async { gate.withPermit { results[s.id] = check(s) } } }.awaitAll()
            }
        }
        val pending = results.values.count { it is Result.Checking }
        val failed = results.values.count { it is Result.Failed }
        // not working first, then slow, then the rest
        val ordered = sources.sortedBy {
            when (val r = results[it.id]) {
                is Result.Failed -> 0
                is Result.Ok -> if (r.slow) 1 else 3
                Result.Unchecked -> 4
                else -> 2
            }
        }
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Column {
                            Text("Source health")
                            Text(
                                if (pending > 0) "Checking ${sources.size - pending} of ${sources.size}…" else "$failed of ${sources.size} not working",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    },
                    actions = {
                        IconButton(enabled = pending == 0, onClick = { round++ }) { Icon(Icons.Outlined.Refresh, contentDescription = "Check again") }
                    },
                )
            },
        ) { padding ->
            LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
                item {
                    Text(
                        "Opens each source's first page. A source that doesn't work here usually doesn't on the website either: its entries can be moved with Migrate.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
                items(ordered, key = { it.id }) { s ->
                    val r = results[s.id] ?: Result.Checking
                    val n = inLibrary[s.id] ?: 0
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            navigator.push(if (r is Result.Failed && n > 0) MigrateMangaScreen(s.id) else BrowseSourceScreen(s.id, null))
                        }.padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val (icon, tint) = when (r) {
                            Result.Checking -> Icons.Outlined.HourglassTop to MaterialTheme.colorScheme.onSurfaceVariant
                            is Result.Failed -> Icons.Outlined.Error to MaterialTheme.colorScheme.error
                            is Result.Ok -> if (r.slow) Icons.Outlined.Schedule to MaterialTheme.colorScheme.tertiary else Icons.Outlined.CheckCircle to MaterialTheme.colorScheme.primary
                            Result.Unchecked -> Icons.Outlined.HelpOutline to MaterialTheme.colorScheme.onSurfaceVariant
                        }
                        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(24.dp))
                        Column(Modifier.weight(1f).padding(start = 16.dp)) {
                            Text(s.name + if (s.lang != "all") " (${s.lang.uppercase()})" else "", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val status = when (r) {
                                Result.Checking -> "Checking…"
                                is Result.Ok -> "${if (r.slow) "Slow" else "Working"} · ${"%.1f".format(r.ms / 1000.0)} s · ${r.count} listed"
                                is Result.Failed -> "Not working · ${r.error}"
                                Result.Unchecked -> "Can't be checked this way: open it to see"
                            }
                            val lib = if (n > 0) " · $n in your library${if (r is Result.Failed) " (tap to migrate them)" else ""}" else ""
                            Text(
                                status + lib,
                                style = MaterialTheme.typography.bodySmall,
                                color = if (r is Result.Failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }

    private suspend fun check(source: HttpSource): Result {
        val t0 = System.currentTimeMillis()
        return try {
            val page = withTimeoutOrNull(TIMEOUT_MS) {
                if (source.supportsLatest) source.getLatestUpdates(1) else source.getPopularManga(1)
            }
            val ms = System.currentTimeMillis() - t0
            when {
                page == null -> Result.Failed(ms, "No answer in ${TIMEOUT_MS / 1000} seconds")
                page.mangas.isEmpty() -> Result.Failed(ms, "Answered, but listed nothing (often Cloudflare or a changed site)")
                else -> Result.Ok(ms, page.mangas.size, ms > SLOW_MS)
            }
        } catch (e: UnsupportedOperationException) {
            Result.Unchecked
        } catch (e: Throwable) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Result.Failed(System.currentTimeMillis() - t0, e.message ?: e.javaClass.simpleName)
        }
    }
}
