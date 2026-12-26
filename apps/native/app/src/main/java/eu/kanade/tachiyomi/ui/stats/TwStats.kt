package eu.kanade.tachiyomi.ui.stats

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.cash.sqldelight.async.coroutines.awaitAsList
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwDays
import eu.kanade.tachiyomi.data.anime.TwNsfw
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tachiyomi.data.Database
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.Calendar
import java.util.TimeZone

// Tachiyomi Web: the parts of the website's Stats that Mihon's don't have: streaks, the last 12 weeks, and anime.

private const val DAY = 86_400_000L
private const val WEEKS = 12
private const val GENRES = 8

private class TwStats(
    val streak: Int,
    val longest: Int,
    /** per week, oldest first: chapters and episodes opened that week */
    val weeks: List<Pair<Int, Int>>,
    val animeInLibrary: Int,
    val episodesWatched: Int,
    val watchMillis: Long,
    /** the most read and watched first */
    val genres: List<Pair<String, Int>>,
    val habits: TwDays.Habits,
)

private fun dayOf(t: Long) = Math.floorDiv(t + TimeZone.getDefault().getOffset(t), DAY)

private suspend fun loadTwStats(): TwStats = withContext(Dispatchers.IO) {
    val read = runCatching {
        Injekt.get<Database>().historyQueries.getAllReadAt().awaitAsList().mapNotNull { it.last_read?.time }
    }.getOrDefault(emptyList())
    val db = AnimeLibrary.db
    val watched = AnimeLibrary.shownHistory().map { it.lastWatched }.filter { it > 0 }
    val library = AnimeLibrary.shownLibrary()
    val episodes = library.flatMap { db.episodes(it.id) }

    // weeks start on Monday, as on the website
    val cal = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        add(Calendar.DAY_OF_MONTH, -((get(Calendar.DAY_OF_WEEK) + 5) % 7))
    }
    val first = cal.timeInMillis - (WEEKS - 1) * 7 * DAY
    val chapters = IntArray(WEEKS)
    val eps = IntArray(WEEKS)
    fun place(t: Long, into: IntArray) {
        val i = Math.floorDiv(t - first, 7 * DAY).toInt()
        if (i in 0 until WEEKS) into[i]++
    }
    read.forEach { place(it, chapters) }
    watched.forEach { place(it, eps) }

    val days = (read + watched).map(::dayOf).toHashSet()
    val today = dayOf(System.currentTimeMillis())
    // today not done yet doesn't break the streak
    var streak = 0
    var d = if (today in days) today else today - 1
    while (d in days) {
        streak++
        d--
    }
    var longest = 0
    for (x in days) {
        if (x - 1 in days) continue
        var n = 1
        while (x + n in days) n++
        longest = maxOf(longest, n)
    }
    val shown = TwNsfw.now()
    val getManga = Injekt.get<tachiyomi.domain.manga.interactor.GetManga>()
    val mangaGenres = Injekt.get<Database>().historyQueries.getReadBetween(java.util.Date(1), java.util.Date(Long.MAX_VALUE)).awaitAsList()
        .filter { it.read }.groupingBy { it.manga_id }.eachCount()
        .mapNotNull { (id, n) -> getManga.await(id)?.takeIf { shown.manga(id, it.source) }?.genre?.let { it to n } }
    val seen = AnimeLibrary.shownHistory().groupBy { it.animeId }.mapNotNull { (id, h) ->
        val done = db.episodes(id).filter { it.seen }.map { it.id }.toSet()
        db.anime(id)?.let { it.genres to h.count { x -> x.episodeId in done } }
    }
    TwStats(
        streak, longest, (0 until WEEKS).map { chapters[it] to eps[it] },
        library.size,
        episodes.count { it.seen },
        (episodes.sumOf { if (it.seen) it.totalSeconds.takeIf { s -> s > 0 } ?: it.lastSecondSeen else it.lastSecondSeen } * 1000).toLong(),
        TwDays.byGenre(mangaGenres + seen), TwDays.habits(read + watched),
    )
}

private fun daysText(n: Int) = "$n ${if (n == 1) "day" else "days"}"

internal fun durationText(ms: Long): String {
    val m = ms / 60_000
    return when {
        m <= 0 -> "None"
        m < 60 -> "${m}m"
        m < 24 * 60 -> "${m / 60}h ${m % 60}m"
        else -> "${m / (24 * 60)}d ${(m / 60) % 24}h"
    }
}

fun LazyListScope.TwStatsSections() {
    for (week in listOf(false, true)) item(key = "tw-wrapped $week") {
        val navigator = LocalNavigator.currentOrThrow
        ElevatedCard(
            onClick = { navigator.push(WrappedScreen(week)) },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            shape = MaterialTheme.shapes.extraLarge,
        ) {
            Column(Modifier.padding(16.dp)) {
                Text("Your ${if (week) "week" else java.time.LocalDate.now().year}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    if (week) "What you read and watched since Monday" else "Your year of reading and watching, with a picture to share",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    item(key = "tw-stats") {
        var stats by remember { mutableStateOf<TwStats?>(null) }
        LaunchedEffect(Unit) { stats = runCatching { loadTwStats() }.getOrNull() }
        val s = stats ?: return@item
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Card("Activity") {
                Row {
                    Item(daysText(s.streak), "Current streak")
                    Item(daysText(s.longest), "Longest streak")
                }
                Row {
                    Item("${s.weeks.last().first}", "Chapters this week")
                    Item("${s.weeks.last().second}", "Episodes this week")
                }
                Weeks(s.weeks)
            }
            Card("Anime") {
                Row {
                    Item("${s.animeInLibrary}", "In library")
                    Item("${s.episodesWatched}", "Episodes watched")
                    Item(durationText(s.watchMillis), "Watch time")
                }
            }
            if (s.genres.isNotEmpty()) {
                Card("Mostly ${s.genres.first().first}") {
                    val most = s.genres.first().second
                    s.genres.take(GENRES).forEach { (name, n) ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(name, Modifier.weight(0.38f), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                            Box(Modifier.weight(0.47f).height(10.dp)) {
                                Box(Modifier.fillMaxWidth((n.toFloat() / most).coerceAtLeast(0.02f)).fillMaxHeight().clip(RoundedCornerShape(5.dp)).background(MaterialTheme.colorScheme.primary))
                            }
                            Text("$n", Modifier.weight(0.15f), textAlign = TextAlign.End, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    Text("Chapters and episodes; a series counts in each of its genres.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            s.habits.best?.let { (day, n) ->
                val names = java.time.format.TextStyle.FULL
                val locale = java.util.Locale.getDefault()
                fun weekday(i: Int, style: java.time.format.TextStyle = names) = java.time.DayOfWeek.of(i + 1).getDisplayName(style, locale)
                val clock = java.time.format.DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, "j"), locale)
                fun hour(i: Int) = java.time.LocalTime.of(i, 0).format(clock)
                Card("When you read and watch") {
                    Text("Mostly around ${hour(s.habits.hour)}, and on a ${weekday(s.habits.weekday)}.", style = MaterialTheme.typography.titleMedium)
                    Bars(s.habits.hours, "By hour: ") { if (it % 6 == 0) hour(it) else "" }
                    Bars(s.habits.weekdays, "By weekday: ") { weekday(it, java.time.format.TextStyle.SHORT) }
                    Text(
                        "Your busiest day was ${day.format(java.time.format.DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM))}: $n chapters and episodes.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/** A bar for each, with a word under those that have one. */
@Composable
private fun Bars(list: List<Int>, about: String, name: (Int) -> String) {
    val max = maxOf(1, list.max())
    Column(Modifier.semantics(mergeDescendants = true) { contentDescription = about + list.mapIndexed { i, n -> "${name(i)} $n" }.joinToString() }) {
        Row(Modifier.fillMaxWidth().height(64.dp), Arrangement.spacedBy(3.dp), Alignment.Bottom) {
            list.forEach { n -> Box(Modifier.weight(1f).fillMaxHeight((n.toFloat() / max).coerceAtLeast(0.02f)).clip(RoundedCornerShape(3.dp)).background(if (n == max) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.primary.copy(alpha = 0.45f))) }
        }
        val words = list.indices.filter { name(it).isNotEmpty() }
        Row(Modifier.fillMaxWidth()) { words.forEach { Text(name(it), Modifier.weight(1f), maxLines = 1, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = if (words.size == list.size) TextAlign.Center else TextAlign.Start) } }
    }
}

@Composable
private fun Card(title: String, content: @Composable () -> Unit) {
    Text(title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(horizontal = 24.dp))
    ElevatedCard(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        shape = MaterialTheme.shapes.extraLarge,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.Item(value: String, label: String) {
    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    }
}

/** Chapters (primary) and episodes (tertiary) per week, the last 12 weeks. */
@Composable
private fun Weeks(weeks: List<Pair<Int, Int>>) {
    val max = maxOf(1, weeks.maxOf { it.first + it.second })
    Column {
        Text(
            "Last $WEEKS weeks: chapters and episodes",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(bottom = 6.dp),
        )
        Row(
            Modifier.fillMaxWidth().height(80.dp).semantics {
                contentDescription = "Chapters and episodes per week: " + weeks.joinToString { "${it.first} and ${it.second}" }
            },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            for ((c, e) in weeks) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Bottom)) {
                    if (e > 0) Bar(e.toFloat() / max, MaterialTheme.colorScheme.tertiary)
                    if (c > 0) Bar(c.toFloat() / max, MaterialTheme.colorScheme.primary)
                    if (c + e == 0) Box(Modifier.fillMaxWidth().height(2.dp).background(MaterialTheme.colorScheme.outlineVariant))
                }
            }
        }
        Spacer(Modifier.height(4.dp))
    }
}

@Composable
private fun Bar(fraction: Float, color: androidx.compose.ui.graphics.Color) {
    Box(Modifier.fillMaxWidth().fillMaxHeight(fraction.coerceIn(0.02f, 1f)).clip(RoundedCornerShape(4.dp)).background(color))
}
