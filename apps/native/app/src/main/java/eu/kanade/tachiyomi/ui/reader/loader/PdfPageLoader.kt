package eu.kanade.tachiyomi.ui.reader.loader

import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.ui.reader.model.ReaderPage
import eu.kanade.tachiyomi.util.storage.PdfFile

/** Tachiyomi Web: a .pdf file, each page drawn when it's needed. */
internal class PdfPageLoader(private val pdf: PdfFile) : PageLoader() {
    override var isLocal: Boolean = true

    override suspend fun getPages(): List<ReaderPage> = List(pdf.pageCount) { i ->
        ReaderPage(i).apply {
            stream = { pdf.getPage(i) }
            status = Page.State.Ready
        }
    }

    override suspend fun loadPage(page: ReaderPage) {
        check(!isRecycled)
    }

    override fun recycle() {
        super.recycle()
        pdf.close()
    }
}
