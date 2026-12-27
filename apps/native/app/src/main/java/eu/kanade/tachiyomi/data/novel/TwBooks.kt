package eu.kanade.tachiyomi.data.novel

import android.content.Context
import android.net.Uri
import com.hippo.unifile.UniFile
import eu.kanade.domain.manga.interactor.UpdateManga
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.util.storage.DiskUtil
import eu.kanade.tachiyomi.util.storage.EpubFile
import eu.kanade.tachiyomi.util.storage.PdfFile
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import mihon.core.common.archive.archiveReader
import mihon.domain.manga.model.toDomainManga
import mihon.domain.source.interactor.UpdateMangaFromRemote
import tachiyomi.domain.chapter.interactor.GetChaptersByMangaId
import tachiyomi.domain.manga.interactor.NetworkToLocalManga
import tachiyomi.domain.storage.service.StorageManager
import tachiyomi.source.local.LocalSource
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File

/** Whether how far a chapter was read is kept in percent: novels, and the chapters of a book (EPUB). */
fun inPercent(source: Long, chapterUrl: String) = isNovel(source) || (source == LocalSource.ID && LocalSource.bookPart(chapterUrl) != null)

/**
 * Tachiyomi Web: EPUB and PDF books from the phone. They're copied into the local source's folder, one folder a book,
 * and put in the library. Nothing of the local source is synced, so they stay on the phone.
 */
object TwBooks {
    val TYPES = arrayOf("application/epub+zip", "application/pdf")

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Adds all of [files] and says how it went. */
    fun addAll(context: Context, files: List<Uri>) {
        if (files.isEmpty()) return
        val app = context.applicationContext
        scope.launch {
            var added = 0
            var problem: String? = null
            for (f in files) runCatching { add(app, f) }.onSuccess { added++ }.onFailure { problem = it.message ?: "The file can't be read" }
            withContext(Dispatchers.Main) {
                app.toast(
                    when {
                        problem == null -> if (added == 1) "Added to your library" else "$added books added to your library"
                        added == 0 -> problem
                        else -> "$added added. One or more weren't: $problem"
                    },
                )
            }
        }
    }

    /** Adds a book; returns its entry and the chapter to read. The same file again only opens the one that's there. */
    suspend fun add(context: Context, uri: Uri): Pair<Long, Long> = withContext(Dispatchers.IO) {
        val named = UniFile.fromUri(context, uri)?.name ?: uri.lastPathSegment.orEmpty().substringAfterLast('/')
        val type = context.contentResolver.getType(uri)
        val ext = listOf("epub", "pdf").find { named.endsWith(".$it", true) }
            ?: listOf("epub", "pdf").getOrNull(TYPES.indexOf(type))
            ?: error("Only EPUB and PDF files can be added")
        val base = Injekt.get<StorageManager>().getLocalSourceDirectory()
            ?: error("Choose where the app keeps its files first: More, Settings, Data and storage")

        // a copy first: what other apps hand over can often be read only once
        val copy = File.createTempFile("book", ".$ext", context.cacheDir)
        try {
            (context.contentResolver.openInputStream(uri) ?: error("The file can't be opened")).use { from -> copy.outputStream().use(from::copyTo) }
            val file = UniFile.fromFile(copy)!!
            val name = named.removeSuffix(".$ext").removeSuffix(".${ext.uppercase()}").ifBlank { "Book" }
            val title = if (ext == "epub") {
                val inside = runCatching { EpubFile(file.archiveReader(context)).use { it.getTitle() } }.getOrElse { error("This EPUB can't be read: the file may be damaged or locked") }
                inside ?: name
            } else {
                // a locked or broken one says so here
                PdfFile(context, file).close()
                name
            }

            val folder = DiskUtil.buildValidFilename(title.trim())
            val dir = base.createDirectory(folder) ?: error("Couldn't make a folder for it")
            var fileName = "${DiskUtil.buildValidFilename(name)}.$ext"
            var n = 1
            while (dir.findFile(fileName).let { it != null && it.length() != copy.length() }) fileName = "${DiskUtil.buildValidFilename(name)} (${++n}).$ext"
            if (dir.findFile(fileName) == null) {
                val target = dir.createFile(fileName) ?: error("Couldn't save it")
                try {
                    target.openOutputStream().use { to -> copy.inputStream().use { it.copyTo(to) } }
                } catch (e: Exception) {
                    target.delete()
                    throw e
                }
            }

            val entry = SManga.create().apply {
                url = folder
                this.title = folder
            }
            val manga = Injekt.get<NetworkToLocalManga>()(entry.toDomainManga(LocalSource.ID))
            Injekt.get<UpdateMangaFromRemote>()(manga, fetchDetails = true, fetchChapters = true).getOrThrow()
            Injekt.get<UpdateManga>().awaitUpdateFavorite(manga.id, true)
            val chapters = Injekt.get<GetChaptersByMangaId>().await(manga.id)
                .filter { it.url.startsWith("$folder/$fileName") }
                .sortedByDescending { it.sourceOrder }
            manga.id to (chapters.find { !it.read } ?: chapters.firstOrNull() ?: error("There's nothing to read in it")).id
        } finally {
            copy.delete()
        }
    }
}
