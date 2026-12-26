package eu.kanade.tachiyomi.ui.stats

import eu.kanade.tachiyomi.data.anime.TwNsfw
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.text.TextPaint
import android.text.TextUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.cash.sqldelight.async.coroutines.awaitAsList
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import coil3.request.ImageRequest
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.manga.components.MangaCover
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.ui.anime.AnimeCover
import eu.kanade.tachiyomi.ui.anime.AnimeDetailsScreen
import eu.kanade.tachiyomi.ui.anime.SocialPeopleDialog
import eu.kanade.tachiyomi.ui.anime.animeCoverRequest
import eu.kanade.tachiyomi.ui.anime.coverBitmap
import eu.kanade.tachiyomi.ui.anime.savePicture
import eu.kanade.tachiyomi.ui.manga.MangaScreen
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tachiyomi.data.Database
import tachiyomi.domain.manga.interactor.GetManga
import tachiyomi.domain.manga.model.Manga
import tachiyomi.domain.manga.model.asMangaCover
import tachiyomi.presentation.core.components.material.Scaffold
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.ByteArrayOutputStream
import java.text.DateFormatSymbols
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date

/*
 * Tachiyomi Web: "Your year" and "Your week": what was read and watched in it, and a picture of it to save or send in Social (as
 * the website's Wrapped). History keeps one row per chapter or episode (when it was last opened), so each counts
 * once, in the year it was last opened.
 */

private const val TOP = 5

/** [manga] or [anime] is set */
private class TopSeries(val manga: Manga?, val anime: AnimeRec?, val count: Int, val ms: Long) {
    val key = manga?.let { "m${it.id}" } ?: "a${anime!!.id}"
    val title = manga?.title ?: anime!!.title
    val genres = manga?.genre ?: anime?.genres.orEmpty()
    val countText get() = "%,d %s%s".format(count, if (anime != null) "episode" else "chapter", if (count == 1) "" else "s")
    fun cover(context: Context) =
        if (manga != null) ImageRequest.Builder(context).data(manga.asMangaCover()) else animeCoverRequest(context, anime!!.coverUrl, anime.source)
}

private class Wrapped(
    /** 0: this week, since Monday */
    val year: Int,
    val chapters: Int,
    val episodes: Int,
    val series: Int,
    val readMs: Long,
    val watchMs: Long,
    val days: Int,
    val streak: Int,
    /** chapters and episodes together, January first; of the week, Monday first */
    val months: List<Int>,
    val genres: List<String>,
    val manga: List<TopSeries>,
    val anime: List<TopSeries>,
) {
    val empty get() = chapters == 0 && episodes == 0
    val name get() = nameOf(year)
}

private fun nameOf(year: Int) = if (year == 0) "week" else "$year"

private fun day(t: Long): LocalDate = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).toLocalDate()

/** The years with anything in the history, newest first (this year always). */
private suspend fun wrappedYears(): List<Int> = withContext(Dispatchers.IO) {
    val read = Injekt.get<Database>().historyQueries.getAllReadAt().awaitAsList().mapNotNull { it.last_read?.time }
    val watched = AnimeLibrary.db.history().map { it.lastWatched }.filter { it > 0 }
    ((read + watched).mapTo(HashSet()) { day(it).year } + LocalDate.now().year).sortedDescending()
}

private suspend fun loadWrapped(year: Int): Wrapped = withContext(Dispatchers.IO) {
    val zone = ZoneId.systemDefault()
    val today = LocalDate.now()
    val first = if (year == 0) today.minusDays(today.dayOfWeek.value - 1L) else LocalDate.of(year, 1, 1)
    val from = first.atStartOfDay(zone).toInstant().toEpochMilli()
    val to = (if (year == 0) first.plusWeeks(1) else first.plusYears(1)).atStartOfDay(zone).toInstant().toEpochMilli()

    class Sum(var count: Int = 0, var ms: Long = 0)

    val months = IntArray(if (year == 0) 7 else 12)
    val days = HashSet<Long>()
    fun add(sum: Sum, at: Long, done: Boolean, ms: Long) {
        val d = day(at)
        days += d.toEpochDay()
        sum.ms += ms
        if (done) {
            sum.count++
            months[if (year == 0) d.dayOfWeek.value - 1 else d.monthValue - 1]++
        }
    }

    val byManga = HashMap<Long, Sum>()
    val getManga = Injekt.get<GetManga>()
    val shown = TwNsfw.now()
    val keep = HashMap<Long, Boolean>()
    Injekt.get<Database>().historyQueries.getReadBetween(Date(from), Date(to)).awaitAsList().forEach {
        if (!keep.getOrPut(it.manga_id) { shown.manga(it.manga_id, getManga.await(it.manga_id)?.source ?: 0L) }) return@forEach
        add(byManga.getOrPut(it.manga_id) { Sum() }, it.last_read!!.time, it.read, it.time_read)
    }
    val db = AnimeLibrary.db
    val byAnime = HashMap<String, Sum>()
    AnimeLibrary.shownHistory().filter { it.lastWatched in from until to }.groupBy { it.animeId }.forEach { (id, list) ->
        val episodes = db.episodes(id).associateBy { it.id }
        val sum = byAnime.getOrPut(id) { Sum() }
        for (h in list) {
            val e = episodes[h.episodeId]
            val s = if (e == null) 0.0 else if (e.seen && e.totalSeconds > 0) e.totalSeconds else e.lastSecondSeen
            add(sum, h.lastWatched, e?.seen == true, (s * 1000).toLong())
        }
    }

    var streak = 0
    for (d in days) {
        if (d - 1 in days) continue
        var n = 1
        while (d + n in days) n++
        streak = maxOf(streak, n)
    }

    val best = compareByDescending<TopSeries> { it.count }.thenByDescending { it.ms }
    val manga = byManga.filterValues { it.count > 0 }.mapNotNull { (id, s) -> getManga.await(id)?.let { TopSeries(it, null, s.count, s.ms) } }.sortedWith(best)
    val anime = byAnime.filterValues { it.count > 0 }.mapNotNull { (id, s) -> db.anime(id)?.let { TopSeries(null, it, s.count, s.ms) } }.sortedWith(best)
    val genres = (manga + anime).flatMap { s -> s.genres.map { it.trim() }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() } }
        .groupBy { it.lowercase() }.values
        .sortedWith(compareByDescending<List<String>> { it.size }.thenBy { it.first().lowercase() })
        .take(TOP).map { it.first() }
    Wrapped(
        year,
        chapters = byManga.values.sumOf { it.count },
        episodes = byAnime.values.sumOf { it.count },
        series = manga.size + anime.size,
        readMs = byManga.values.sumOf { it.ms },
        watchMs = byAnime.values.sumOf { it.ms },
        days = days.size,
        streak = streak,
        months = months.toList(),
        genres = genres,
        manga = manga.take(TOP),
        anime = anime.take(TOP),
    )
}

/** The year as a 1080 × 1350 picture, in the app's colors. Series in [hidden] are left out of it. */
private suspend fun wrappedPicture(context: Context, w: Wrapped, hidden: Set<String>, colors: ColorScheme): Bitmap = withContext(Dispatchers.IO) {
    val width = 1080
    val height = 1350
    val pad = 72f
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG)
    val bold = Typeface.create("sans-serif", Typeface.BOLD)
    val medium = Typeface.create("sans-serif-medium", Typeface.NORMAL)

    // one line, cut with … when it doesn't fit
    fun text(s: String, x: Float, y: Float, max: Float, size: Float, color: androidx.compose.ui.graphics.Color, face: Typeface = Typeface.SANS_SERIF) {
        paint.textSize = size
        paint.color = color.toArgb()
        paint.typeface = face
        canvas.drawText(TextUtils.ellipsize(s, paint, max, TextUtils.TruncateAt.END).toString(), x, y, paint)
    }
    val full = width - 2 * pad

    canvas.drawColor(colors.background.toArgb())
    text("Tachiyomi Web", pad, 100f, full, 34f, colors.primary, medium)
    text("My ${w.name}", pad, 200f, full, 96f, colors.onSurface, bold)

    val stats = buildList {
        if (w.chapters > 0 || w.episodes == 0) add("%,d".format(w.chapters) to if (w.chapters == 1) "chapter read" else "chapters read")
        if (w.episodes > 0) add("%,d".format(w.episodes) to if (w.episodes == 1) "episode watched" else "episodes watched")
        add(
            durationText(w.readMs + w.watchMs) to when {
                w.readMs > 0 && w.watchMs > 0 -> "reading and watching"
                w.watchMs > 0 -> "watching"
                else -> "reading"
            },
        )
        add("${w.streak}" to if (w.streak == 1) "day streak" else "days in a row")
        if (size < 4) add("${w.series}" to "series")
    }
    val gap = 24f
    val bw = (full - gap) / 2
    val bh = 144f
    val top0 = 244f
    stats.forEachIndexed { i, (value, label) ->
        val x = pad + (i % 2) * (bw + gap)
        val y = top0 + (i / 2) * (bh + gap)
        paint.color = colors.surfaceContainerHigh.toArgb()
        canvas.drawRoundRect(RectF(x, y, x + bw, y + bh), 28f, 28f, paint)
        text(value, x + 32, y + 74, bw - 64, 56f, colors.primary, bold)
        text(label, x + 32, y + 116, bw - 64, 28f, colors.onSurfaceVariant)
    }

    // the top series, manga and anime together
    val top = (w.manga + w.anime).filter { it.key !in hidden }.sortedWith(compareByDescending<TopSeries> { it.count }.thenByDescending { it.ms }).take(TOP)
    if (top.isNotEmpty()) {
        var y = top0 + 2 * (bh + gap) + 48
        text("Top series", pad, y, full, 40f, colors.onSurface, bold)
        y += 28
        val cw = 78f
        val ch = 110f
        for (s in top) {
            val box = RectF(pad, y, pad + cw, y + ch)
            canvas.save()
            canvas.clipPath(Path().apply { addRoundRect(box, 12f, 12f, Path.Direction.CW) })
            paint.color = colors.surfaceContainerHigh.toArgb()
            canvas.drawRect(box, paint)
            coverBitmap(s.cover(context), cw.toInt(), ch.toInt())?.let { c ->
                // filled, cropped in the middle
                val k = maxOf(cw / c.width, ch / c.height)
                val sw = (cw / k).toInt()
                val sh = (ch / k).toInt()
                val sx = (c.width - sw) / 2
                val sy = (c.height - sh) / 2
                canvas.drawBitmap(c, Rect(sx, sy, sx + sw, sy + sh), box, Paint(Paint.FILTER_BITMAP_FLAG))
            }
            canvas.restore()
            text(s.title, pad + cw + 28, y + 48, full - cw - 28, 34f, colors.onSurface, medium)
            text(s.countText, pad + cw + 28, y + 88, full - cw - 28, 27f, colors.onSurfaceVariant)
            y += ch + 14
        }
    }
    if (w.genres.isNotEmpty()) text(w.genres.joinToString(" · "), pad, height - 44f, full, 28f, colors.onSurfaceVariant)
    bitmap
}

class WrappedScreen(private val week: Boolean = false) : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val social by TwSocial.state.collectAsState()
        val colors = MaterialTheme.colorScheme
        var year by rememberSaveable { mutableIntStateOf(if (week) 0 else LocalDate.now().year) }
        var years by remember { mutableStateOf(listOf(LocalDate.now().year)) }
        var data by remember { mutableStateOf<Wrapped?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        // series left out of the picture (others see it)
        var hidden by remember { mutableStateOf(emptySet<String>()) }
        var picture by remember { mutableStateOf<Bitmap?>(null) }
        var sharing by remember { mutableStateOf(false) }

        fun png(b: Bitmap) = ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        // Android 8 and 9: where to save it is picked by hand
        val createDoc = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
            val b = picture
            if (uri != null && b != null) {
                scope.launch {
                    val ok = withContext(Dispatchers.IO) { runCatching { context.contentResolver.openOutputStream(uri)!!.use { it.write(png(b)) } }.isSuccess }
                    context.toast(if (ok) "Saved" else "Couldn't save it")
                }
            }
        }
        DisposableEffect(Unit) {
            TwSocial.connect()
            onDispose { TwSocial.disconnect() }
        }
        LaunchedEffect(Unit) { runCatching { wrappedYears() }.onSuccess { years = it } }
        LaunchedEffect(year) {
            data = null
            error = null
            runCatching { loadWrapped(year) }.onSuccess { data = it }.onFailure { error = it.message ?: "Couldn't read the history" }
        }
        LaunchedEffect(data, hidden, colors) {
            // never the old picture while a series is being taken out of it
            picture = null
            val d = data
            if (d != null && !d.empty) picture = wrappedPicture(context, d, hidden, colors)
        }

        Scaffold(
            topBar = { AppBar(title = "Your ${nameOf(year)}", navigateUp = navigator::pop, scrollBehavior = it) },
        ) { padding ->
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(padding).padding(vertical = 8.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    (listOf(0) + years).forEach { y -> FilterChip(selected = y == year, onClick = { year = y }, label = { Text(if (y == 0) "This week" else "$y") }) }
                }
                val d = data
                if (d == null || d.empty) {
                    Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                        when {
                            error != null -> Text(error!!)
                            d == null -> CircularProgressIndicator()
                            else -> Text("Nothing read or watched ${if (year == 0) "this week" else "in $year"} yet", color = colors.onSurfaceVariant)
                        }
                    }
                    return@Column
                }
                val stats = listOf(
                    "%,d".format(d.chapters) to if (d.chapters == 1) "chapter read" else "chapters read",
                    "%,d".format(d.episodes) to if (d.episodes == 1) "episode watched" else "episodes watched",
                    durationText(d.readMs) to "reading",
                    durationText(d.watchMs) to "watching",
                    "${d.days}" to if (d.days == 1) "day you read or watched" else "days you read or watched",
                    "${d.streak}" to if (d.streak == 1) "day, your longest streak" else "days, your longest streak",
                )
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    stats.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            pair.forEach { (value, label) ->
                                Column(Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(colors.surfaceContainer).padding(16.dp)) {
                                    Text(value, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = colors.primary)
                                    Text(label, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                                }
                            }
                        }
                    }
                }
                // Monday first
                val names = DateFormatSymbols.getInstance().run { if (d.year == 0) weekdays.drop(2) + weekdays[1] else months.toList() }
                Months(d.months, names)
                val busiest = d.months.indexOf(d.months.max())
                Note(
                    "Your busiest ${if (d.year == 0) "day" else "month"} was ${names[busiest]}." +
                        if (d.genres.isNotEmpty()) " Your top genres: ${d.genres.joinToString(", ")}." else "",
                )
                val toggle: (String) -> Unit = { hidden = if (it in hidden) hidden - it else hidden + it }
                Top("Top manga", d.manga, hidden, toggle) { navigator.push(MangaScreen(it.manga!!.id)) }
                Top("Top anime", d.anime, hidden, toggle) { navigator.push(AnimeDetailsScreen(it.anime!!.id)) }

                Header("Share it")
                Note("Whoever gets this picture sees the series in it. Tap the eye next to a series above to leave it out.")
                Box(
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).width(260.dp).aspectRatio(1080f / 1350f)
                        .clip(RoundedCornerShape(16.dp)).background(colors.surfaceContainer),
                    contentAlignment = Alignment.Center,
                ) {
                    val b = picture
                    if (b != null) Image(b.asImageBitmap(), contentDescription = "Your ${d.name} as a picture", Modifier.fillMaxSize()) else CircularProgressIndicator()
                }
                Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(enabled = picture != null, onClick = {
                        val b = picture ?: return@OutlinedButton
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            scope.launch {
                                val ok = withContext(Dispatchers.IO) { runCatching { savePicture(context, png(b), "my-${nameOf(year)}") }.getOrDefault(false) }
                                context.toast(if (ok) "Saved to Pictures/Tachiyomi Web" else "Couldn't save it")
                            }
                        } else {
                            createDoc.launch("my-${nameOf(year)}.png")
                        }
                    }) { Text("Save") }
                    if (TwSocial.enabled && social.available) {
                        Button(enabled = picture != null, onClick = { sharing = true }) { Text("Send in Social") }
                    }
                }
                Note("From the history on this phone. Each chapter or episode counts once, when you last opened it.")
            }
        }
        val b = picture
        if (sharing && b != null) {
            SocialPeopleDialog("Send your ${nameOf(year)}", "Send", withNote = true, everyone = true, notePlaceholder = "Add a message (optional)", onDismiss = { sharing = false }) { to, note ->
                val bytes = withContext(Dispatchers.Default) { png(b) }
                // a picture belongs to one conversation, so each gets its own
                for (id in to) TwSocial.sendMessage(id, note.trim(), TwSocial.uploadImage(bytes))
                context.toast("Sent: it's in your chat")
            }
        }
    }

    @Composable
    private fun Header(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp))
    }

    @Composable
    private fun Note(text: String) {
        Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
    }

    /** Chapters and episodes together, per month (or day of the week). */
    @Composable
    private fun Months(months: List<Int>, names: List<String>) {
        val max = maxOf(1, months.max())
        Row(
            Modifier.fillMaxWidth().padding(16.dp).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(12.dp).height(120.dp)
                .semantics { contentDescription = "Chapters and episodes: " + months.mapIndexed { i, n -> "${names[i]} $n" }.joinToString() },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            months.forEachIndexed { i, n ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                        if (n > 0) {
                            Box(
                                Modifier.fillMaxWidth().fillMaxHeight((n.toFloat() / max).coerceAtLeast(0.03f)).clip(RoundedCornerShape(4.dp))
                                    .background(MaterialTheme.colorScheme.primary),
                            )
                        } else {
                            Box(Modifier.fillMaxWidth().height(2.dp).background(MaterialTheme.colorScheme.outlineVariant))
                        }
                    }
                    // the whole name doesn't fit under a bar
                    Text(names[i].take(1), maxLines = 1, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }

    @Composable
    private fun Top(title: String, list: List<TopSeries>, hidden: Set<String>, toggle: (String) -> Unit, open: (TopSeries) -> Unit) {
        if (list.isEmpty()) return
        Header(title)
        list.forEachIndexed { i, s ->
            val off = s.key in hidden
            Row(
                Modifier.fillMaxWidth().clickable { open(s) }.padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("${i + 1}", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                if (s.manga != null) {
                    MangaCover.Book(data = s.manga.asMangaCover(), modifier = Modifier.width(40.dp))
                } else {
                    AnimeCover(s.anime!!.coverUrl, s.anime.source, Modifier.width(40.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(s.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(
                        s.countText + if (s.ms >= 60_000) " · ${durationText(s.ms)}" else "",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = { toggle(s.key) }) {
                    Icon(
                        if (off) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                        contentDescription = if (off) "Put ${s.title} back in the picture" else "Leave ${s.title} out of the picture",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}
