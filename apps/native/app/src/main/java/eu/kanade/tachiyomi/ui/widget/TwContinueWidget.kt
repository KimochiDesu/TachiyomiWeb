package eu.kanade.tachiyomi.ui.widget

import eu.kanade.tachiyomi.data.anime.TwNsfw
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.clickable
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
import androidx.glance.layout.ContentScale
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
import coil3.request.ImageRequest
import eu.kanade.tachiyomi.core.security.SecurityPreferences
import eu.kanade.tachiyomi.data.anime.AnimeCalendar
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.ui.anime.animeCoverRequest
import eu.kanade.tachiyomi.ui.anime.coverBitmap
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import eu.kanade.tachiyomi.util.system.dpToPx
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
import tachiyomi.presentation.widget.util.appWidgetInnerRadius
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import tachiyomi.presentation.widget.R as WidgetR

/** A row of a widget. */
class ContinueItem(val title: String, val sub: String, val at: Long, val intent: Intent, val cover: Bitmap?)

private const val MAX_ITEMS = 10
private const val COVER_WIDTH = 40
private const val COVER_HEIGHT = 60

/** Tachiyomi Web: a list of covers on the home screen. Hidden while the app is locked, as the Updates widget is. */
abstract class TwListWidget(private val empty: String) : GlanceAppWidget() {

    protected abstract suspend fun load(context: Context): List<ContinueItem>

    override val sizeMode = SizeMode.Exact

    @SuppressLint("RestrictedApi")
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val foreground = ColorProvider(WidgetR.color.appwidget_on_background)
        val muted = ColorProvider(WidgetR.color.appwidget_on_surface_variant)
        val frame = GlanceModifier.fillMaxSize()
            .background(ImageProvider(WidgetR.drawable.appwidget_background))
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
                else -> LazyColumn(frame.padding(horizontal = 8.dp)) {
                    items(items.list!!) { Item(it, foreground, muted) }
                }
            }
        }
    }

    @Composable
    private fun Item(item: ContinueItem, foreground: ColorProvider, muted: ColorProvider) {
        Row(
            GlanceModifier.fillMaxWidth().padding(vertical = 5.dp).clickable(actionStartActivity(item.intent)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val size = GlanceModifier.width(COVER_WIDTH.dp).height(COVER_HEIGHT.dp).appWidgetInnerRadius()
            if (item.cover != null) {
                Image(ImageProvider(item.cover), contentDescription = null, contentScale = ContentScale.Crop, modifier = size)
            } else {
                Box(size.background(ColorProvider(WidgetR.color.appwidget_surface_variant))) {}
            }
            Spacer(GlanceModifier.width(12.dp))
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
class TwContinueWidget : TwListWidget("Nothing to go on with yet") {

    private fun number(n: Double) = if (n % 1.0 == 0.0) n.toLong().toString() else n.toString()

    override suspend fun load(context: Context): List<ContinueItem> {
        class Entry(val title: String, val sub: String, val at: Long, val intent: Intent, val cover: ImageRequest.Builder)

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
                if (c.lastPageRead > 0) "$name · page ${c.lastPageRead + 1}" else name,
                h.readAt?.time ?: 0,
                ReaderActivity.newIntent(context, h.mangaId, c.id).own("chapter-${c.id}"),
                ImageRequest.Builder(context).data(h.coverData),
            )
        }
        val anime = AnimeLibrary.resume(AnimeLibrary.shownHistory(nsfw = false), MAX_ITEMS).map { (a, e, at) ->
            val name = AnimeLibrary.label(e)
            Entry(
                a.title,
                if (e.lastSecondSeen > 0) "$name · ${AnimeLibrary.formatSeconds(e.lastSecondSeen)}" else name,
                at,
                AnimePlayerActivity.intent(context, e.id).own("episode-${e.id}"),
                animeCoverRequest(context, a.coverUrl, a.source),
            )
        }
        return (manga + anime).sortedByDescending { it.at }.take(MAX_ITEMS).map {
            ContinueItem(it.title, it.sub, it.at, it.intent, cover(it.cover))
        }
    }
}

/** "Out today": the episodes your library's shows have today, and when they air. */
class TwOutTodayWidget : TwListWidget("Nothing comes out today") {
    override suspend fun load(context: Context) = AnimeCalendar.outToday(nsfw = false).take(MAX_ITEMS).map { (u, sub) ->
        ContinueItem(
            u.anime.title, sub, u.airs?.at ?: 0,
            Intent(context, MainActivity::class.java).setAction(MainActivity.INTENT_ANIME).putExtra(MainActivity.INTENT_ANIME, u.anime.id).own("anime-${u.anime.id}"),
            cover(animeCoverRequest(context, u.anime.coverUrl, u.anime.source)),
        )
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
