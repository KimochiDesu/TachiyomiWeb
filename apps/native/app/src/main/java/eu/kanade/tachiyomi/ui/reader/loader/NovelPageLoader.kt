package eu.kanade.tachiyomi.ui.reader.loader

import eu.kanade.tachiyomi.data.novel.NovelText
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.ui.reader.model.ReaderPage

/**
 * Tachiyomi Web: a chapter of text, for [eu.kanade.tachiyomi.ui.novel.NovelReaderActivity]. The text is in [text];
 * its "pages" are the percents read, 0 to 100, so the reader's progress, history and the rest work as for manga.
 */
internal class NovelPageLoader(override var isLocal: Boolean, private val load: suspend () -> NovelText) : PageLoader() {

    lateinit var text: NovelText
        private set

    override suspend fun getPages(): List<ReaderPage> {
        text = load()
        if (text.html.isBlank()) error("There's no text in this chapter")
        return List(101) { ReaderPage(it).apply { status = Page.State.Ready } }
    }
}
