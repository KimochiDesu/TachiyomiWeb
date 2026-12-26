package eu.kanade.tachiyomi.ui.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.RectF
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.util.TypedValue
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.appwidget.AndroidRemoteViews
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.layout.Box
import androidx.glance.layout.fillMaxSize
import androidx.glance.unit.ColorProvider
import app.cash.sqldelight.async.coroutines.awaitAsList
import coil3.request.ImageRequest
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.core.security.SecurityPreferences
import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.data.anime.TwDays
import eu.kanade.tachiyomi.data.anime.TwFresh
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.data.anime.TwUpNext
import eu.kanade.tachiyomi.ui.anime.animeCoverRequest
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.ui.widget.TwWidgets.anime
import eu.kanade.tachiyomi.ui.widget.TwWidgets.manga
import eu.kanade.tachiyomi.ui.widget.TwWidgets.page
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import logcat.LogPriority
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Database
import tachiyomi.domain.history.interactor.GetNextChapters
import tachiyomi.domain.manga.interactor.GetManga
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

private const val DAYS = 7

/** "Up next": your own list of what to read or watch next, in your order. */
class TwUpNextWidget : TwListWidget("Put series in Up next from the menu on their page, and they wait here") {
    override suspend fun load(context: Context): List<ContinueItem>? {
        // what the NSFW view shows isn't for the home screen, so it isn't asked for then
        if (AnimeSync.enabled && !TwNsfw.on.value) withTimeoutOrNull(5000) { runCatching { TwUpNext.load() } }
        fun left(n: Int, what: String) = if (n == 0) "All caught up" else "$n $what${if (n == 1) "" else "s"} to go"
        return TwUpNext.kept().take(10).mapNotNull { (s, _) ->
            val source = s.sourceId.toLongOrNull() ?: return@mapNotNull null
            if (s.kind == "anime") {
                val a = AnimeLibrary.db.library().find { it.source == source && it.url == s.url } ?: return@mapNotNull null
                val n = AnimeLibrary.db.episodes(a.id).count { !it.seen }
                ContinueItem(a.title, left(n, "episode"), 0, TwWidgets.open(context).anime(a.id), TwWidgets.cover(animeCoverRequest(context, a.coverUrl, a.source)))
            } else {
                val id = TwSocial.localManga(s) ?: return@mapNotNull null
                val m = Injekt.get<GetManga>().await(id) ?: return@mapNotNull null
                val n = Injekt.get<GetNextChapters>().await(id).size
                ContinueItem(m.title, left(n, "chapter"), 0, TwWidgets.open(context).manga(id), TwWidgets.cover(ImageRequest.Builder(context).data(m)))
            }
        }.ifEmpty { null }
    }
}

/** "This week": seven slanted strips, one for each day from today, with what comes out in it. */
class TwWeekWidget : TwWidget<List<TwWeekWidget.Day>>("Nothing in your library comes out this week") {

    /** [covers]: of the day's first shows; [show]: its id, when it's the only one */
    class Day(val date: LocalDate, val count: Int, val covers: List<Bitmap>, val show: String?)

    override suspend fun load(context: Context): List<Day>? {
        val airing = withTimeoutOrNull(5000) { runCatching { TwAniList.airing() }.getOrNull() }.orEmpty()
        val today = LocalDate.now()
        val byDay = AnimeCalendar.load(airing, today, nsfw = false).groupBy { it.date }
        val days = List(DAYS) { i ->
            val shows = byDay[today.plusDays(i.toLong())].orEmpty().distinctBy { it.anime.id }
            val covers = shows.take(TURNS).mapNotNull { TwWidgets.cover(animeCoverRequest(context, it.anime.coverUrl, it.anime.source)) }
            Day(today.plusDays(i.toLong()), shows.size, covers, shows.singleOrNull()?.anime?.id)
        }
        return days.takeIf { it.any { d -> d.count > 0 } }
    }

    @Composable
    override fun Page(context: Context, data: List<Day>, frame: GlanceModifier, foreground: ColorProvider, muted: ColorProvider) {
        val size = LocalSize.current
        val views = remember(data, size) { week(context, data, size.width.value, size.height.value) }
        Box(frame) { AndroidRemoteViews(views, GlanceModifier.fillMaxSize()) }
    }

    private fun week(context: Context, data: List<Day>, width: Float, height: Float): RemoteViews {
        // three days are enough where seven would be slivers
        val days = if (width < NARROW) data.take(3) else data
        val low = height < 120
        val label = if (low) LABEL_LOW else LABEL
        val turns = if (TwWidgets.still(context)) 1 else days.maxOf { it.covers.size }.coerceAtLeast(1)
        val dp = TwWidgets.scale(context, width, height - label, turns)
        val w = TwWidgets.px(width, dp)
        val h = TwWidgets.px(height - label, dp)
        return RemoteViews(context.packageName, R.layout.tw_widget_week).apply {
            setImageViewBitmap(R.id.tw_tone, TwWidgetArt.tone(w, h, dp, whole = true))
            setImageViewBitmap(R.id.tw_gutter, TwWidgetArt.cuts(days.size, w, h, dp))
            // a day with several shows fades from one to the next
            removeAllViews(R.id.tw_pages)
            repeat(turns) { t ->
                val art = TwWidgetArt.strips(days.map { it.covers.getOrNull(t % it.covers.size.coerceAtLeast(1)) }, w, h, TwWidgets.round(context) * dp)
                addView(R.id.tw_pages, RemoteViews(context.packageName, R.layout.tw_widget_art).apply { setImageViewBitmap(R.id.tw_art, art) })
            }
            setViewPadding(R.id.tw_strips, 0, 0, 0, (label * context.resources.displayMetrics.density).toInt())
            removeAllViews(R.id.tw_days)
            days.forEachIndexed { i, d -> addView(R.id.tw_days, day(context, d, today = i == 0, low)) }
        }
    }

    private fun day(context: Context, d: Day, today: Boolean, low: Boolean) = RemoteViews(context.packageName, if (today) R.layout.tw_widget_day_today else R.layout.tw_widget_day).apply {
        val name = d.date.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.getDefault())
        val shows = if (d.count == 1) "1 show" else "${d.count} shows"
        setTextViewText(R.id.tw_title, name)
        setTextViewText(R.id.tw_line, if (d.count > 0) shows else "")
        setViewVisibility(R.id.tw_line, if (low) android.view.View.GONE else android.view.View.VISIBLE)
        setContentDescription(R.id.tw_panel, "${d.date.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault())}, ${if (d.count > 0) shows else "nothing"}")
        val open = TwWidgets.open(context)
        setOnClickPendingIntent(R.id.tw_panel, TwWidgets.pending(context, d.show?.let { open.anime(it) } ?: open.page(MainActivity.PAGE_CALENDAR)))
    }

    companion object {
        /** How many of a day's shows its strip fades through. */
        private const val TURNS = 3
        private const val LABEL = 44f
        private const val LABEL_LOW = 28f
    }
}

/**
 * "New for you": the series with something new this week, as a stack of cards to flick through. Android takes a stack
 * only straight in the widget, where Glance can't put it, so this one is made without it.
 */
class TwNewWidgetReceiver : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle?) = refresh(context)

    private fun refresh(context: Context) {
        val done = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                // a broadcast has ten seconds
                withTimeoutOrNull(9000) { TwNewWidget.update(context) }
            } catch (e: Exception) {
                logcat(LogPriority.ERROR, e) { "Failed to update the cards" }
            } finally {
                done.finish()
            }
        }
    }
}

object TwNewWidget {
    suspend fun update(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, TwNewWidgetReceiver::class.java))
        if (ids.isEmpty()) return
        val locked = Injekt.get<SecurityPreferences>().useAuthenticator.get()
        val data = if (locked) emptyList() else load(context)
        for (id in ids) {
            manager.updateAppWidget(
                id,
                when {
                    locked -> message(context, context.getString(R.string.appwidget_unavailable_locked))
                    data.isEmpty() -> message(context, "Nothing new this week")
                    else -> sized(manager.getAppWidgetOptions(id)) { w, h -> deck(context, data, w, h) }
                },
            )
        }
    }

    /** The widget at the sizes the launcher shows it in: upright and on its side. */
    private fun sized(options: Bundle, make: (Float, Float) -> RemoteViews): RemoteViews {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES).orEmpty().distinct().take(2)
            if (sizes.isNotEmpty()) return RemoteViews(sizes.associateWith { make(it.width, it.height) })
        }
        fun size(key: String, or: Int) = options.getInt(key).takeIf { it > 0 } ?: or
        return make(size(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 150).toFloat(), size(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 300).toFloat())
    }

    private fun message(context: Context, text: String) = RemoteViews(context.packageName, R.layout.tw_widget_message).apply {
        setTextViewText(R.id.tw_line, text)
        setOnClickPendingIntent(R.id.tw_panel, TwWidgets.pending(context, TwWidgets.open(context)))
    }

    private suspend fun load(context: Context): List<ContinueItem> =
        TwFresh.load(System.currentTimeMillis() - DAYS * 24 * 3600_000L, nsfw = false).take(8).map { x ->
            val open = TwWidgets.open(context)
            x.anime?.let { a -> ContinueItem(x.title, x.sub, x.at, open.anime(a.id), TwWidgets.cover(animeCoverRequest(context, a.coverUrl, a.source))) }
                ?: ContinueItem(x.title, x.sub, x.at, open.manga(x.manga!!.mangaId), TwWidgets.cover(ImageRequest.Builder(context).data(x.manga)))
        }

    private fun deck(context: Context, data: List<ContinueItem>, width: Float, height: Float): RemoteViews {
        // before Android 12 a stack needs a service of its own, and too low its cards can't be told apart: they turn
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || height < 120 || data.size == 1) {
            return TwWidgets.cards(context, data.take(if (TwWidgets.still(context)) 1 else 3), width, height)
        }
        return RemoteViews(context.packageName, R.layout.tw_widget_deck).apply {
            // the cards are a bit smaller than the stack, to show the ones behind, and have a margin
            val w = width * 0.9f - 9
            val h = height * 0.9f - 9
            val cards = RemoteViews.RemoteCollectionItems.Builder().setHasStableIds(true).setViewTypeCount(1)
            data.forEach { x ->
                val card = TwWidgets.card(context, x, w, h, data.size, click = false)
                // a stack makes its cards as small as their text otherwise
                card.setViewLayoutWidth(R.id.tw_art, w, TypedValue.COMPLEX_UNIT_DIP)
                card.setViewLayoutHeight(R.id.tw_art, h, TypedValue.COMPLEX_UNIT_DIP)
                card.setOnClickFillInIntent(R.id.tw_panel, Intent(x.intent.action).putExtras(x.intent))
                cards.addItem(x.intent.categories.first().hashCode().toLong(), card)
            }
            setRemoteAdapter(R.id.tw_deck, cards.build())
            // mutable, so each card can say which series; it can only open this app
            setPendingIntentTemplate(
                R.id.tw_deck,
                PendingIntent.getActivity(context, 0, TwWidgets.open(context).addCategory("deck"), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
        }
    }
}

/** "Streak": the days in a row you read or watched, over the last weeks as screentone. */
class TwStreakWidget : TwWidget<TwStreakWidget.Streak>("Read or watch something today to start a streak") {

    /** [count]: chapters and episodes by day number; [now], [longest]: days in a row */
    class Streak(val count: Map<Long, Int>, val today: Long, val now: Int, val longest: Int)

    override suspend fun load(context: Context): Streak? {
        val read = Injekt.get<Database>().historyQueries.getAllReadAt().awaitAsList().mapNotNull { it.last_read?.time }
        val watched = AnimeLibrary.db.history().map { it.lastWatched }
        val zone = ZoneId.systemDefault()
        val count = (read + watched).filter { it > 0 }.groupingBy { Instant.ofEpochMilli(it).atZone(zone).toLocalDate().toEpochDay() }.eachCount()
        val today = LocalDate.now().toEpochDay()
        val (now, longest) = TwDays.streak(count.keys, today)
        return if (count.isEmpty()) null else Streak(count, today, now, longest)
    }

    @Composable
    override fun Page(context: Context, data: Streak, frame: GlanceModifier, foreground: ColorProvider, muted: ColorProvider) {
        val size = LocalSize.current
        val views = remember(data, size) { streak(context, data, size.width.value, size.height.value) }
        Box(frame) { AndroidRemoteViews(views, GlanceModifier.fillMaxSize()) }
    }

    private fun streak(context: Context, data: Streak, width: Float, height: Float): RemoteViews {
        val dp = TwWidgets.scale(context, width, height, 1)
        val wide = width >= NARROW
        val low = height < 120
        // wide: beside the number; else under it, and a low square has no room for them
        val into = if (wide) RectF(118f, 14f, width - 14f, height - 14f) else RectF(14f, 88f, width - 14f, height - 14f)
        // dots as big as coins would be all there is to see
        val most = 7 * 24f
        if (into.height() > most) if (wide) into.inset(0f, (into.height() - most) / 2) else into.top = into.bottom - most
        val days = if (!wide && into.height() < 50) null else TwWidgetArt.days(
            data.count, data.today, TwWidgets.px(width, dp), TwWidgets.px(height, dp), RectF(into.left * dp, into.top * dp, into.right * dp, into.bottom * dp),
        )
        fun things(n: Int) = if (n == 0) "Nothing yet today" else "$n today"
        val lines = listOf(if (data.now == 1) "day" else "days in a row", "Longest: ${data.longest}", things(data.count[data.today] ?: 0))
        return RemoteViews(context.packageName, R.layout.tw_widget_streak).apply {
            setImageViewBitmap(R.id.tw_tone, days)
            setTextViewText(R.id.tw_title, "${data.now}")
            setTextViewTextSize(R.id.tw_title, TypedValue.COMPLEX_UNIT_SP, if (low) 36f else 44f)
            setInt(R.id.tw_text, "setGravity", if (wide || days == null) android.view.Gravity.CENTER_VERTICAL else android.view.Gravity.TOP)
            setContentDescription(R.id.tw_panel, "Streak: ${data.now} days in a row. ${lines[1]}. ${lines[2]}")
            removeAllViews(R.id.tw_pages)
            lines.take(if (TwWidgets.still(context)) 1 else 3).forEach { t ->
                addView(R.id.tw_pages, RemoteViews(context.packageName, R.layout.tw_widget_line).apply { setTextViewText(R.id.tw_line, t) })
            }
            setOnClickPendingIntent(R.id.tw_panel, TwWidgets.pending(context, TwWidgets.open(context).page(MainActivity.PAGE_STATS)))
        }
    }
}

class TwUpNextWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget get() = TwUpNextWidget()
}

class TwWeekWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget get() = TwWeekWidget()
}

class TwStreakWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget get() = TwStreakWidget()
}
