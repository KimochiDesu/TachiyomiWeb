package eu.kanade.tachiyomi.data.novel

import android.app.Application
import android.content.Context
import android.net.Uri
import com.hippo.unifile.UniFile
import eu.kanade.domain.manga.interactor.UpdateManga
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwServer
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.data.anime.objects
import eu.kanade.tachiyomi.data.anime.text
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.util.storage.DiskUtil
import eu.kanade.tachiyomi.util.storage.EpubFile
import eu.kanade.tachiyomi.util.storage.PdfFile
import eu.kanade.tachiyomi.util.system.isConnectedToWifi
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import logcat.LogPriority
import mihon.core.common.archive.archiveReader
import mihon.domain.manga.model.toDomainManga
import mihon.domain.source.interactor.UpdateMangaFromRemote
import okhttp3.OkHttpClient
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Database
import tachiyomi.data.subscribeToList
import tachiyomi.domain.chapter.interactor.GetChaptersByMangaId
import tachiyomi.domain.download.service.DownloadPreferences
import tachiyomi.domain.manga.interactor.GetManga
import tachiyomi.domain.manga.interactor.NetworkToLocalManga
import tachiyomi.domain.storage.service.StorageManager
import tachiyomi.source.local.LocalSource
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File
import java.util.concurrent.TimeUnit

/** Whether how far a chapter was read is kept in percent: novels, and the chapters of a book (EPUB). */
fun inPercent(source: Long, chapterUrl: String) = isNovel(source) || (source == LocalSource.ID && LocalSource.bookPart(chapterUrl) != null)

/**
 * Tachiyomi Web: EPUB and PDF books from the phone. They're copied into the local source's folder, one folder a book,
 * and put in the library. Those stay on the phone (nothing of the local source is synced); the ones added on the
 * website are kept on the server and come here too (server/books.mjs).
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

    /** The entries that are books with text: they're shown with the novels. */
    val withText: Flow<Set<Long>> get() = Injekt.get<Database>().chaptersQueries.getTextBooks().subscribeToList().map { it.toSet() }.distinctUntilChanged()

    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_books", 0) }
    private val client by lazy { OkHttpClient.Builder().readTimeout(60, TimeUnit.SECONDS).build() }
    private val fetching = Mutex()

    /** couldn't be added: not downloaded again until the app starts anew */
    private val failed = mutableSetOf<String>()

    private fun folderOf(title: String) = DiskUtil.buildValidFilename(title.trim())

    /** A book's entry in this phone's library, by the title it was kept under. */
    suspend fun local(title: String): Long? = Injekt.get<GetManga>().await(folderOf(title), LocalSource.ID)?.takeIf { it.favorite }?.id

    /** An entry's books as Social shares them; null when the server has none of it. */
    suspend fun shared(folder: String): TwSocial.Series? {
        val books = objects(TwServer.call("/__account/books").optJSONArray("books")).filter { folderOf(it.optString("title")) == folder }
        if (books.isEmpty()) return null
        return TwSocial.Series("-1", "", folder, null, null, null, "book", books.map { it.getString("id") })
    }

    /** Adds a book someone shared: it's ours on the server then, and comes here like the others, also if it was deleted here before. */
    suspend fun addShared(share: TwSocial.Share) {
        prefs.edit().putStringSet("had", prefs.getStringSet("had", null).orEmpty() - share.series.books.toSet()).apply()
        TwSocial.react(share.id, "added")
    }

    /** Gets the books added on the website that this phone never had: one deleted here stays deleted. */
    suspend fun fetch(context: Context) = fetching.withLock {
        // without a folder to keep them in yet, a later time
        if (!AnimeSync.enabled || Injekt.get<StorageManager>().getLocalSourceDirectory() == null) return@withLock
        // an older server has none
        val books = runCatching { objects(TwServer.call("/__account/books").optJSONArray("books")) }.getOrNull() ?: return@withLock
        val added = mutableListOf<String>()
        for (b in books) {
            val id = b.getString("id")
            val had = prefs.getStringSet("had", null).orEmpty()
            if (id in had || id in failed) continue
            if (Injekt.get<DownloadPreferences>().downloadOnlyOverWifi.get() && !context.isConnectedToWifi()) break
            val name = b.getString("name")
            val ext = name.substringAfterLast('.').lowercase()
            withContext(Dispatchers.IO) {
                val copy = File.createTempFile("book", ".$ext", context.cacheDir)
                try {
                    // a lost connection isn't the book's fault: tried again with the next
                    val here = runCatching {
                        client.newCall(AnimeSync.signedRequest("/__account/books/$id").build()).execute().use { r ->
                            r.isSuccessful && copy.outputStream().use { r.body.byteStream().copyTo(it) } == b.getLong("size")
                        }
                    }.getOrDefault(false)
                    if (!here) return@withContext
                    runCatching { addFile(context, copy, name.dropLast(ext.length + 1), ext, b.text("title")) }
                        .onSuccess {
                            prefs.edit().putStringSet("had", had + id).apply()
                            added += b.text("title") ?: name
                        }
                        .onFailure {
                            failed += id
                            logcat(LogPriority.ERROR, it) { "The book $name from the server couldn't be added" }
                        }
                } finally {
                    copy.delete()
                }
            }
        }
        if (added.isNotEmpty()) {
            withContext(Dispatchers.Main) { context.toast(if (added.size == 1) "Added to your library: ${added[0]}" else "${added.size} books from your server added to your library") }
        }
    }

    /** Adds a book; returns its entry and the chapter to read. The same file again only opens the one that's there. */
    suspend fun add(context: Context, uri: Uri): Pair<Long, Long> = withContext(Dispatchers.IO) {
        val named = UniFile.fromUri(context, uri)?.name ?: uri.lastPathSegment.orEmpty().substringAfterLast('/')
        val type = context.contentResolver.getType(uri)
        val ext = listOf("epub", "pdf").find { named.endsWith(".$it", true) }
            ?: listOf("epub", "pdf").getOrNull(TYPES.indexOf(type))
            ?: error("Only EPUB and PDF files can be added")

        // a copy first: what other apps hand over can often be read only once
        val copy = File.createTempFile("book", ".$ext", context.cacheDir)
        try {
            (context.contentResolver.openInputStream(uri) ?: error("The file can't be opened")).use { from -> copy.outputStream().use(from::copyTo) }
            addFile(context, copy, named.removeSuffix(".$ext").removeSuffix(".${ext.uppercase()}").ifBlank { "Book" }, ext)
        } finally {
            copy.delete()
        }
    }

    /** [title]: the entry it belongs to, else the book's own title. */
    private suspend fun addFile(context: Context, copy: File, name: String, ext: String, title: String? = null): Pair<Long, Long> {
        val base = Injekt.get<StorageManager>().getLocalSourceDirectory()
            ?: error("Choose where the app keeps its files first: More, Settings, Data and storage")
        val file = UniFile.fromFile(copy)!!
        val own = if (ext == "epub") {
            runCatching { EpubFile(file.archiveReader(context)).use { it.getTitle() } }.getOrElse { error("This EPUB can't be read: the file may be damaged or locked") }
        } else {
            // a locked or broken one says so here
            PdfFile(context, file).close()
            null
        }

        val folder = folderOf(title ?: own ?: name)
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
        return manga.id to (chapters.find { !it.read } ?: chapters.firstOrNull() ?: error("There's nothing to read in it")).id
    }
}
