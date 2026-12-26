package eu.kanade.tachiyomi.ui.widget

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.SystemClock
import android.provider.Settings
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.AndroidRemoteViews
import androidx.glance.appwidget.CircularProgressIndicator
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import coil3.request.ImageRequest
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.core.security.SecurityPreferences
import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.ui.anime.animeCoverRequest
import eu.kanade.tachiyomi.ui.anime.coverBitmap
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import eu.kanade.tachiyomi.util.system.dpToPx
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.onEach
import logcat.LogPriority
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Database
import tachiyomi.data.subscribeToOne
import tachiyomi.domain.history.interactor.GetHistory
import tachiyomi.domain.history.interactor.GetNextChapters
import tachiyomi.presentation.widget.components.LockedWidget
import tachiyomi.presentation.widget.util.appWidgetBackgroundRadius
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import tachiyomi.presentation.widget.R as WidgetR

/**
 * A panel or a row of a widget. [progress]: how far it's watched, 0 to 1; [counting]: [at] is still to come, and the
 * panel counts down to it; [time]: what stands before a row.
 */
class ContinueItem(
    val title: String,
    val sub: String,
    val at: Long,
    val intent: Intent,
    val cover: Bitmap?,
    val progress: Float = 0f,
    val counting: Boolean = false,
    val time: String? = null,
)

private const val MAX_ITEMS = 10

/** How many of the latest the big panel turns through. */
private const val MAX_PAGES = 3
private const val COVER_WIDTH = 200
private const val COVER_HEIGHT = 300

/** Below this there's no room for both a row's time and its cover, nor for big text. */
private const val NARROW = 240
private const val SLICE_WIDTH = 60
private const val SLICE_HEIGHT = 56

/**
 * Tachiyomi Web: a manga page on the home screen, a big panel over a list. Hidden while the app is locked, as the
 * Updates widget is. [pages]: how many of the first ones the panel turns through.
 */
abstract class TwListWidget(private val empty: String, private val pages: Int = 1) : GlanceAppWidget() {

    protected abstract suspend fun load(context: Context): List<ContinueItem>

    override val sizeMode = SizeMode.Exact

    @SuppressLint("RestrictedApi")
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val foreground = ColorProvider(WidgetR.color.appwidget_on_background)
        val muted = ColorProvider(WidgetR.color.appwidget_on_surface_variant)
        val frame = GlanceModifier.fillMaxSize()
            .background(ImageProvider(R.drawable.tw_widget_background))
            .appWidgetBackground()
            .appWidgetBackgroundRadius()
        val state = continueItems(context)
        provideContent {
            val items by remember { state }.collectAsState(initial = Loaded(null, locked = false))
            when {
                items.locked -> LockedWidget(foreground = foreground, modifier = frame)
                items.list == null -> Box(frame, contentAlignment = Alignment.Center) { CircularProgressIndicator(color = foreground) }
                items.list!!.isEmpty() -> Box(frame.padding(12.dp), contentAlignment = Alignment.Center) {
                    Text(empty, style = TextStyle(color = muted, fontSize = 13.sp))
                }
                else -> Page(context, items.list!!, frame, foreground, muted)
            }
        }
    }

    @Composable
    private fun Page(context: Context, list: List<ContinueItem>, frame: GlanceModifier, foreground: ColorProvider, muted: ColorProvider) {
        val size = LocalSize.current
        // the pages turn by themselves, unless the phone's animations are off
        val still = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        val turning = if (still) 1 else pages
        val rows = list.drop(turning)
        // too low for the panel and a row: only the panel
        val alone = rows.isEmpty() || size.height < 170.dp
        val height = if (alone) size.height else (size.height * 0.56f).coerceIn(104.dp, 170.dp)
        val views = remember(list, size) { panels(context, list.take(turning), size.width.value, height.value, alone) }
        Column(frame) {
            AndroidRemoteViews(views, GlanceModifier.fillMaxWidth().height(height))
            if (!alone) {
                LazyColumn(GlanceModifier.fillMaxWidth().defaultWeight().padding(horizontal = 12.dp)) {
                    items(rows) { Item(context, it, size.width.value < NARROW, foreground, muted) }
                }
            }
        }
    }

    /** The big panel, or a flipper that turns through several. */
    private fun panels(context: Context, list: List<ContinueItem>, width: Float, height: Float, alone: Boolean): RemoteViews {
        val shown = list.map { panel(context, it, width, height, alone) }
        if (shown.size == 1) return shown[0]
        return RemoteViews(context.packageName, R.layout.tw_widget_pages).apply {
            removeAllViews(R.id.tw_pages)
            shown.forEach { addView(R.id.tw_pages, it) }
        }
    }

    private fun panel(context: Context, item: ContinueItem, width: Float, height: Float, alone: Boolean): RemoteViews {
        val res = context.resources
        // a widget's pictures have a size limit: 2 pixels per dp are enough for a cover
        val dp = minOf(res.displayMetrics.density, 2f)
        val round = res.getDimension(WidgetR.dimen.appwidget_background_radius) / res.displayMetrics.density * dp
        val w = (width * dp).toInt().coerceAtLeast(1)
        val h = (height * dp).toInt().coerceAtLeast(1)
        return RemoteViews(context.packageName, R.layout.tw_widget_panel).apply {
            setInt(R.id.tw_panel, "setBackgroundResource", if (alone) R.drawable.tw_widget_panel_alone else R.drawable.tw_widget_panel_top)
            setImageViewBitmap(R.id.tw_tone, TwWidgetArt.tone(w, h, dp, whole = item.cover == null))
            setImageViewBitmap(R.id.tw_art, item.cover?.let { TwWidgetArt.cover(it, w, h, round, alone) })
            setImageViewBitmap(R.id.tw_gutter, item.cover?.let { TwWidgetArt.gutter(w, h, dp) })
            setTextViewText(R.id.tw_title, item.title)
            setTextViewText(R.id.tw_line, item.sub)
            // small: the countdown has to fit left of the cut, and under the title. Always set, a resized widget keeps its views
            val narrow = width < NARROW
            setTextViewTextSize(R.id.tw_title, TypedValue.COMPLEX_UNIT_SP, if (narrow) 15f else 18f)
            setTextViewTextSize(R.id.tw_countdown, TypedValue.COMPLEX_UNIT_SP, if (narrow) 18f else 26f)
            setInt(R.id.tw_title, "setMaxLines", if (item.counting && height < 110) 1 else 2)
            setViewVisibility(R.id.tw_countdown, if (item.counting) View.VISIBLE else View.GONE)
            if (item.counting) {
                setChronometerCountDown(R.id.tw_countdown, true)
                setChronometer(R.id.tw_countdown, SystemClock.elapsedRealtime() + item.at - System.currentTimeMillis(), null, true)
            }
            setViewVisibility(R.id.tw_progress, if (item.progress > 0) View.VISIBLE else View.GONE)
            setProgressBar(R.id.tw_progress, 1000, (item.progress * 1000).toInt(), false)
            setOnClickPendingIntent(
                R.id.tw_panel,
                PendingIntent.getActivity(context, 0, item.intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
        }
    }

    @Composable
    private fun Item(context: Context, item: ContinueItem, narrow: Boolean, foreground: ColorProvider, muted: ColorProvider) {
        Row(
            GlanceModifier.fillMaxWidth().padding(vertical = 5.dp).clickable(actionStartActivity(item.intent)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (item.time != null) {
                Text(
                    item.time,
                    maxLines = 1,
                    modifier = GlanceModifier.width(68.dp),
                    style = TextStyle(color = foreground, fontSize = 14.sp, fontWeight = FontWeight.Bold),
                )
            }
            if (item.time == null || !narrow) {
                val dp = context.resources.displayMetrics.density
                val slice = remember(item) { TwWidgetArt.slice(item.cover, (SLICE_WIDTH * dp).toInt(), (SLICE_HEIGHT * dp).toInt()) }
                Image(ImageProvider(slice), contentDescription = null, modifier = GlanceModifier.width(SLICE_WIDTH.dp).height(SLICE_HEIGHT.dp))
                Spacer(GlanceModifier.width(8.dp))
            }
            Column(GlanceModifier.defaultWeight()) {
                Text(item.title, maxLines = 1, style = TextStyle(color = foreground, fontSize = 14.sp, fontWeight = FontWeight.Medium))
                Text(item.sub, maxLines = 1, style = TextStyle(color = muted, fontSize = 12.sp))
            }
        }
    }

    @OptIn(FlowPreview::class, kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private fun continueItems(context: Context): Flow<Loaded> = signals().debounce(300)
        .mapLatest { locked -> Loaded(if (locked) emptyList() else load(context), locked) }
        .flowOn(Dispatchers.IO)

    companion object {

        /** Keeps the widgets on the home screen up to date while the app runs. */
        @OptIn(FlowPreview::class)
        fun start(context: Context, scope: CoroutineScope) {
            signals().debounce(1500)
                .onEach {
                    try {
                        TwContinueWidget().updateAll(context)
                        TwOutTodayWidget().updateAll(context)
                    } catch (e: Exception) {
                        logcat(LogPriority.ERROR, e) { "Failed to update the widgets" }
                    }
                }
                .flowOn(Dispatchers.Default)
                .launchIn(scope)
        }

        /** Whether the app is locked, again with every change to what was read or watched. */
        private fun signals(): Flow<Boolean> = combine(
            Injekt.get<Database>().historyQueries.changeSignal().subscribeToOne(),
            AnimeLibrary.db.changes,
            Injekt.get<SecurityPreferences>().useAuthenticator.changes(),
            TwNsfw.tags,
        ) { _, _, locked, _ -> locked }

        // each widget row needs an intent of its own, and Android tells them apart by category, not by extras
        internal fun Intent.own(id: String) = addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).addCategory(id)

        internal suspend fun cover(request: ImageRequest.Builder) = coverBitmap(request, COVER_WIDTH.dpToPx, COVER_HEIGHT.dpToPx)
    }
}

/** "Continue": the chapters and episodes you stopped in, or the next ones, the latest first; a tap goes straight there. */
class TwContinueWidget : TwListWidget("Read or watch something, and it waits here", MAX_PAGES) {

    private fun number(n: Double) = if (n % 1.0 == 0.0) n.toLong().toString() else n.toString()

    override suspend fun load(context: Context): List<ContinueItem> {
        class Entry(val title: String, val sub: String, val at: Long, val intent: Intent, val cover: ImageRequest.Builder, val progress: Float = 0f)

        // the home screen never shows what the NSFW filter hides
        val shown = TwNsfw.now(nsfw = false)
        val next = Injekt.get<GetNextChapters>()
        val manga = ArrayList<Entry>()
        for (h in Injekt.get<GetHistory>().subscribe("").first()) {
            if (manga.size >= MAX_ITEMS) break
            if (!shown.manga(h.mangaId, h.coverData.sourceId)) continue
            val c = next.await(h.mangaId, h.chapterId, onlyUnread = false).firstOrNull { !it.read } ?: continue
            val name = if (c.chapterNumber >= 0) "Chapter ${number(c.chapterNumber)}" else c.name
            manga += Entry(
                h.title,
                if (c.lastPageRead > 0) "$name, page ${c.lastPageRead + 1}" else name,
                h.readAt?.time ?: 0,
                ReaderActivity.newIntent(context, h.mangaId, c.id).own("chapter-${c.id}"),
                ImageRequest.Builder(context).data(h.coverData),
            )
        }
        val anime = AnimeLibrary.resume(AnimeLibrary.shownHistory(nsfw = false), MAX_ITEMS).map { (a, e, at) ->
            val name = AnimeLibrary.label(e)
            Entry(
                a.title,
                if (e.lastSecondSeen > 0) "$name, ${AnimeLibrary.formatSeconds(e.lastSecondSeen)}" else name,
                at,
                AnimePlayerActivity.intent(context, e.id).own("episode-${e.id}"),
                animeCoverRequest(context, a.coverUrl, a.source),
                if (e.totalSeconds > 0) (e.lastSecondSeen / e.totalSeconds).toFloat().coerceIn(0f, 1f) else 0f,
            )
        }
        return (manga + anime).sortedByDescending { it.at }.take(MAX_ITEMS).map {
            ContinueItem(it.title, it.sub, it.at, it.intent, cover(it.cover), it.progress)
        }
    }
}

/** "Out today": the episodes your library's shows have today. The next one is the big panel and counts down. */
class TwOutTodayWidget : TwListWidget("Nothing comes out today") {
    override suspend fun load(context: Context): List<ContinueItem> {
        val now = System.currentTimeMillis()
        val clock = DateFormat.getTimeInstance(DateFormat.SHORT)
        val all = AnimeCalendar.outToday(nsfw = false).take(MAX_ITEMS).map { (u, _) ->
            val airs = u.airs
            val coming = airs != null && airs.at > now
            ContinueItem(
                u.anime.title,
                when {
                    airs == null -> "Probably a new episode"
                    coming -> "Episode ${airs.episode}"
                    else -> "Episode ${airs.episode} is out"
                },
                airs?.at ?: 0,
                Intent(context, MainActivity::class.java).setAction(MainActivity.INTENT_ANIME).putExtra(MainActivity.INTENT_ANIME, u.anime.id)
                    // over the reader or the player, which are above it when open
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP).own("anime-${u.anime.id}"),
                cover(animeCoverRequest(context, u.anime.coverUrl, u.anime.source)),
                counting = coming,
                time = airs?.let { clock.format(Date(it.at)) } ?: "Today",
            )
        }
        val first = all.getOrNull(lead(all.map { it.at }, now)) ?: return emptyList()
        if (first.counting) TwOutTodayJob.at(context, first.at)
        return listOf(first) + (all - first)
    }

    companion object {
        /** Which of the day's times (in order, 0 when unknown) is the big panel: the next to come, else the last that was. */
        internal fun lead(times: List<Long>, now: Long): Int =
            times.indexOfFirst { it > now }.takeIf { it >= 0 } ?: times.indexOfLast { it > 0 }.coerceAtLeast(0)
    }
}

/** Draws "Out today" again when an episode airs: its countdown is over, and the next one's begins. */
class TwOutTodayJob(private val context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        TwOutTodayWidget().updateAll(context)
        return Result.success()
    }

    companion object {
        fun at(context: Context, time: Long) {
            val request = OneTimeWorkRequestBuilder<TwOutTodayJob>()
                .setInitialDelay(time - System.currentTimeMillis() + 2000, TimeUnit.MILLISECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("TwOutToday", ExistingWorkPolicy.REPLACE, request)
        }
    }
}

/** [list]: null while it loads */
private class Loaded(val list: List<ContinueItem>?, val locked: Boolean)

class TwContinueWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget
        get() = TwContinueWidget()
}

class TwOutTodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget
        get() = TwOutTodayWidget()
}
