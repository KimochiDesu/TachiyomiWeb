package eu.kanade.tachiyomi.ui.novel

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import eu.kanade.presentation.reader.ChapterListDialog
import eu.kanade.presentation.util.formattedMessage
import tachiyomi.core.common.Constants
import eu.kanade.tachiyomi.data.anime.TwSwitchSource
import eu.kanade.tachiyomi.ui.anime.SwitchMangaSourceDialog
import eu.kanade.tachiyomi.ui.base.activity.BaseActivity
import eu.kanade.tachiyomi.ui.main.MainActivity
import eu.kanade.tachiyomi.ui.reader.ReaderActivity
import eu.kanade.tachiyomi.ui.reader.ReaderViewModel
import eu.kanade.tachiyomi.ui.reader.loader.NovelPageLoader
import eu.kanade.tachiyomi.ui.reader.model.ReaderChapter
import eu.kanade.tachiyomi.ui.reader.setting.ReaderSettingsScreenModel
import eu.kanade.tachiyomi.ui.webview.WebViewActivity
import eu.kanade.tachiyomi.util.system.toast
import eu.kanade.tachiyomi.util.view.setComposeContent
import kotlinx.coroutines.launch
import tachiyomi.core.common.util.lang.launchNonCancellable
import tachiyomi.i18n.MR
import tachiyomi.presentation.core.i18n.stringResource

/**
 * Tachiyomi Web: the reader for light novels. The manga reader's [ReaderViewModel] does the rest (progress, history,
 * tracking, syncing, downloads): a chapter's "pages" are the percents read ([NovelPageLoader]).
 */
class NovelReaderActivity : BaseActivity() {

    private val viewModel by viewModels<ReaderViewModel>()
    private val prefs get() = viewModel.readerPreferences
    private val bars by lazy { WindowCompat.getInsetsController(window, window.decorView) }

    /** The percent on the screen, and the last one saved with its chapter. */
    private var percent = -1
    private var saved: Pair<Long?, Int>? = null

    init {
        registerSecureActivity(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (prefs.keepScreenOn.get()) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val manga = intent.getLongExtra("manga", -1)
        val chapter = intent.getLongExtra("chapter", -1)
        if (manga == -1L || chapter == -1L) return finish()
        if (viewModel.needsInit()) {
            lifecycleScope.launchNonCancellable {
                viewModel.init(manga, chapter, null).onFailure { e ->
                    viewModel.showLoadFailed(chapter, with(this@NovelReaderActivity) { e.formattedMessage })
                }
            }
        }
        setComposeContent { Reader() }
    }

    override fun onResume() {
        super.onResume()
        viewModel.restartReadTimer()
        showBars(viewModel.state.value.menuVisible)
    }

    override fun onPause() {
        save()
        lifecycleScope.launchNonCancellable {
            viewModel.updateHistory()
            viewModel.syncAfterReading()
        }
        super.onPause()
    }

    override fun finish() {
        viewModel.onActivityFinish()
        super.finish()
    }

    private fun showBars(show: Boolean) {
        if (show || !prefs.fullscreen.get()) bars.show(WindowInsetsCompat.Type.systemBars()) else bars.hide(WindowInsetsCompat.Type.systemBars())
    }

    private fun toggleMenu() {
        val show = !viewModel.state.value.menuVisible
        viewModel.showMenus(show)
        showBars(show)
    }

    /** Keeps how far the chapter was read; at 100 it's finished. */
    private fun save() {
        val chapter = viewModel.state.value.currentChapter ?: return
        val page = chapter.pages?.getOrNull(percent) ?: return
        if (saved == chapter.chapter.id to percent) return
        saved = chapter.chapter.id to percent
        viewModel.onPageSelected(page, "$percent%", false)
    }

    /** Opens the next or the previous chapter; one that doesn't load says why, and this one stays. */
    private fun go(chapter: ReaderChapter?, load: suspend () -> Unit) {
        if (chapter == null || viewModel.state.value.isLoadingAdjacentChapter) return
        save()
        lifecycleScope.launch {
            viewModel.updateHistory()
            viewModel.restartReadTimer()
            load()
            (chapter.state as? ReaderChapter.State.Error)?.let { toast(with(this@NovelReaderActivity) { it.error.formattedMessage }) }
        }
    }

    private fun open(manga: Long, chapter: Long) {
        finish()
        startActivity(ReaderActivity.newIntent(this, manga, chapter))
    }

    @Composable
    private fun Reader() {
        val state by viewModel.state.collectAsState()
        val chapter = state.currentChapter
        val text = remember(chapter) { (chapter?.pageLoader as? NovelPageLoader)?.text }

        LaunchedEffect(chapter) {
            if (chapter == null) return@LaunchedEffect
            percent = -1
            // the next file in the folder may be a comic: the other reader's
            if (chapter.pageLoader !is NovelPageLoader) return@LaunchedEffect open(chapter.chapter.manga_id!!, chapter.chapter.id!!)
            state.viewerChapters?.nextChapter?.let { viewModel.preload(it) }
        }

        NovelScreen(
            manga = state.manga,
            chapter = chapter?.chapter,
            text = text,
            startAt = chapter?.requestedPage ?: 0,
            previous = state.viewerChapters?.prevChapter?.chapter,
            next = state.viewerChapters?.nextChapter?.chapter,
            loadingOther = state.isLoadingAdjacentChapter,
            menu = state.menuVisible,
            bookmarked = state.bookmarked,
            prefs = prefs,
            onPercent = { percent = it },
            onSettled = ::save,
            onTap = ::toggleMenu,
            onBack = ::finish,
            onPrevious = { go(state.viewerChapters?.prevChapter, viewModel::loadPreviousChapter) },
            onNext = { go(state.viewerChapters?.nextChapter, viewModel::loadNextChapter) },
            onBookmark = viewModel::toggleChapterBookmark,
            onChapters = viewModel::openChapterListDialog,
            onSettings = viewModel::openSettingsDialog,
            onOtherSource = { chapter?.chapter?.id?.let { viewModel.findOtherSource(it, null) }; Unit }.takeIf { TwSwitchSource.canSwitch(state.manga) },
            onWebView = state.manga?.let { manga ->
                (text?.webUrl ?: viewModel.getChapterUrl())?.let { url -> { startActivity(WebViewActivity.newIntent(this, url, manga.source, manga.title)) } }
            },
        )

        val close = viewModel::closeDialog
        when (val dialog = state.dialog) {
            is ReaderViewModel.Dialog.LoadFailed -> AlertDialog(
                onDismissRequest = ::finish,
                title = { Text("The chapter didn't load") },
                text = { Text(dialog.reason) },
                dismissButton = {
                    TextButton(onClick = { viewModel.findOtherSource(dialog.chapterId, dialog.reason, initial = true) }) { Text("Find on another source") }
                },
                confirmButton = {
                    TextButton(onClick = { state.manga?.let { open(it.id, dialog.chapterId) } }) { Text(stringResource(MR.strings.action_retry)) }
                },
            )

            is ReaderViewModel.Dialog.FindSource -> SwitchMangaSourceDialog(
                chapterId = dialog.chapterId,
                reason = dialog.reason,
                canMove = true,
                onDismiss = { if (dialog.initial) finish() else close() },
                onOpen = { mangaId, chapterId, source ->
                    if (chapterId != null) return@SwitchMangaSourceDialog open(mangaId, chapterId)
                    toast("$source doesn't have this chapter: here's the series there")
                    finish()
                    startActivity(
                        Intent(this, MainActivity::class.java).apply {
                            action = Constants.SHORTCUT_MANGA
                            putExtra(Constants.MANGA_EXTRA, mangaId)
                            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        },
                    )
                },
            )

            ReaderViewModel.Dialog.Settings -> NovelSettingsSheet(prefs, close)

            ReaderViewModel.Dialog.ChapterList -> {
                val settings = remember { ReaderSettingsScreenModel(viewModel.state, {}, {}) }
                var chapters by remember { mutableStateOf(viewModel.getChapters()) }
                ChapterListDialog(
                    onDismissRequest = close,
                    screenModel = settings,
                    chapters = chapters,
                    onClickChapter = {
                        close()
                        save()
                        lifecycleScope.launch {
                            viewModel.updateHistory()
                            viewModel.restartReadTimer()
                            viewModel.loadNewChapterFromDialog(it)
                        }
                    },
                    onBookmark = { c ->
                        viewModel.toggleBookmark(c.id, !c.bookmark)
                        chapters = chapters.map { if (it.chapter.id == c.id) it.copy(chapter = c.copy(bookmark = !c.bookmark)) else it }
                    },
                    dateRelativeTime = state.dateRelativeTime,
                )
            }

            else -> {}
        }
    }

    companion object {
        fun newIntent(context: Context, manga: Long, chapter: Long) = Intent(context, NovelReaderActivity::class.java).apply {
            putExtra("manga", manga)
            putExtra("chapter", chapter)
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
    }
}
