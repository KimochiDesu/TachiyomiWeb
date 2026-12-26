package eu.kanade.tachiyomi.ui.widget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.glance.appwidget.updateAll
import coil3.request.ImageRequest
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.core.security.SecurityPreferences
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.anime.TwSocialNotifier
import eu.kanade.tachiyomi.data.anime.TwUpNext
import eu.kanade.tachiyomi.ui.anime.coverBitmap
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.util.system.dpToPx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import logcat.LogPriority
import tachiyomi.core.common.Constants
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Database
import tachiyomi.data.subscribeToOne
import tachiyomi.domain.updates.interactor.GetUpdates
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import kotlin.math.sqrt
import tachiyomi.presentation.widget.R as WidgetR

private const val WEEK = 7 * 24 * 3600_000L

/** Tachiyomi Web: what the home screen widgets share. */
object TwWidgets {

    private val all by lazy { listOf(TwContinueWidget(), TwOutTodayWidget(), TwUpNextWidget(), TwWeekWidget(), TwStreakWidget()) }

    /** Keeps the widgets on the home screen up to date while the app runs. */
    @OptIn(FlowPreview::class)
    fun start(context: Context, scope: CoroutineScope) {
        signals().debounce(1500)
            .onEach {
                try {
                    all.forEach { it.updateAll(context) }
                    TwNewWidget.update(context)
                } catch (e: Exception) {
                    logcat(LogPriority.ERROR, e) { "Failed to update the widgets" }
                }
            }
            .flowOn(Dispatchers.Default)
            .launchIn(scope)
    }

    /** Whether the app is locked, again with every change to what the widgets show. */
    fun signals(): Flow<Boolean> = combine(
        combine(Injekt.get<Database>().historyQueries.changeSignal().subscribeToOne(), freshChapters(), AnimeLibrary.db.changes) { _, _, _ -> },
        TwUpNext.items,
        TwNsfw.tags,
        Injekt.get<SecurityPreferences>().useAuthenticator.changes(),
    ) { _, _, _, locked -> locked }

    private fun freshChapters() = Injekt.get<GetUpdates>().subscribe(read = false, after = System.currentTimeMillis() - WEEK)

    /** The phone's animations are off. */
    fun still(context: Context) = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

    // each part of a widget needs an intent of its own, and Android tells them apart by category, not by extras
    fun Intent.own(id: String): Intent = addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).addCategory(id)

    /** Opens the app over the reader or the player, which are above it when open. */
    fun open(context: Context): Intent =
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    fun Intent.anime(id: String) = setAction(MainActivity.INTENT_ANIME).putExtra(MainActivity.INTENT_ANIME, id).own("anime-$id")

    fun Intent.manga(id: Long) = setAction(Constants.SHORTCUT_MANGA).putExtra(Constants.MANGA_EXTRA, id).own("manga-$id")

    fun Intent.page(path: String) = setAction(MainActivity.INTENT_PAGE).putExtra(TwSocialNotifier.EXTRA_PAGE, path).own("page-$path")

    fun pending(context: Context, intent: Intent): PendingIntent =
        PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    suspend fun cover(request: ImageRequest.Builder) = coverBitmap(request, 200.dpToPx, 300.dpToPx)

    /**
     * Pixels per dp for a widget's pictures. Android allows six bytes for each pixel of the screen in one widget, which
     * is drawn for both ways to hold the phone; each of [count] pictures of [width] x [height] takes up to six.
     */
    fun scale(context: Context, width: Float, height: Float, count: Int): Float {
        val screen = context.resources.displayMetrics
        val fits = sqrt(0.4f * screen.widthPixels * screen.heightPixels / (width * height * count))
        return minOf(screen.density, 2f, fits)
    }

    /** The widget's corners in dp. */
    fun round(context: Context) = context.resources.run { getDimension(WidgetR.dimen.appwidget_background_radius) / displayMetrics.density }

    fun px(dp: Float, scale: Float) = (dp * scale).toInt().coerceAtLeast(1)

    /** Turns through several by itself. */
    fun pages(context: Context, list: List<RemoteViews>, layout: Int = R.layout.tw_widget_pages): RemoteViews =
        list.singleOrNull() ?: RemoteViews(context.packageName, layout).apply {
            removeAllViews(R.id.tw_pages)
            list.forEach { addView(R.id.tw_pages, it) }
        }

    /** The big panel, one of [count]: the text left of a slanted cut, the cover right of it. [alone]: there's no list under it. */
    fun panel(context: Context, item: ContinueItem, width: Float, height: Float, count: Int, alone: Boolean): RemoteViews {
        val dp = scale(context, width, height, count)
        val w = px(width, dp)
        val h = px(height, dp)
        val round = round(context) * dp
        return RemoteViews(context.packageName, R.layout.tw_widget_panel).apply {
            setInt(R.id.tw_panel, "setBackgroundResource", if (alone) R.drawable.tw_widget_panel_alone else R.drawable.tw_widget_panel_top)
            setImageViewBitmap(R.id.tw_tone, TwWidgetArt.tone(w, h, dp, whole = item.cover == null))
            setImageViewBitmap(R.id.tw_art, item.cover?.let { TwWidgetArt.cover(it, w, h, round, alone) })
            setImageViewBitmap(R.id.tw_gutter, item.cover?.let { TwWidgetArt.gutter(w, h, dp) })
            // always set: a resized widget keeps its views
            setInt(R.id.tw_title, "setMaxLines", if (item.counting && height < 110) 1 else 2)
            setTextViewTextSize(R.id.tw_countdown, TypedValue.COMPLEX_UNIT_SP, 26f)
            text(item)
            setOnClickPendingIntent(R.id.tw_panel, pending(context, item.intent))
        }
    }

    /** A cover with its title under a slanted cut, one of [count]. [click]: off where the list it's in handles the taps. */
    fun card(context: Context, item: ContinueItem, width: Float, height: Float, count: Int, click: Boolean = true): RemoteViews {
        val dp = scale(context, width, height, count)
        val w = px(width, dp)
        val h = px(height, dp)
        val round = round(context) * dp
        // low: what matters most of it
        val low = height < 120
        val sub = !(low && item.counting)
        val band = (28 + (if (sub) 17 else 0) + (if (item.counting) 25 else 0) + (if (item.progress > 0) 9 else 0)) * dp
        return RemoteViews(context.packageName, R.layout.tw_widget_card).apply {
            setImageViewBitmap(R.id.tw_tone, TwWidgetArt.band(w, h, round, band.takeIf { item.cover != null }))
            setImageViewBitmap(R.id.tw_art, item.cover?.let { TwWidgetArt.poster(it, w, h, dp, round, band) })
            text(item)
            setViewVisibility(R.id.tw_line, if (sub) View.VISIBLE else View.GONE)
            if (click) setOnClickPendingIntent(R.id.tw_panel, pending(context, item.intent))
        }
    }

    /** Cards that take their turn. */
    fun cards(context: Context, list: List<ContinueItem>, width: Float, height: Float) = pages(context, list.map { card(context, it, width, height, list.size) })

    private fun RemoteViews.text(item: ContinueItem) {
        setTextViewText(R.id.tw_title, item.title)
        setTextViewText(R.id.tw_line, item.sub)
        setViewVisibility(R.id.tw_countdown, if (item.counting) View.VISIBLE else View.GONE)
        if (item.counting) {
            setChronometerCountDown(R.id.tw_countdown, true)
            setChronometer(R.id.tw_countdown, SystemClock.elapsedRealtime() + item.at - System.currentTimeMillis(), null, true)
        }
        setViewVisibility(R.id.tw_progress, if (item.progress > 0) View.VISIBLE else View.GONE)
        setProgressBar(R.id.tw_progress, 1000, (item.progress * 1000).toInt(), false)
    }
}
