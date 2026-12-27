package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.tachiyomi.data.backup.models.BackupChapter
import eu.kanade.tachiyomi.data.backup.models.BackupManga
import eu.kanade.tachiyomi.network.await
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/** Tachiyomi Web: whether your server's library changed, without downloading it. */
object TachiyomiWebSyncCheck {

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }

    /** True when the server says the library is still [etag]; false when it changed or can't say (an older server). */
    suspend fun serverUnchanged(host: String, token: String, etag: String): Boolean {
        if (host.isBlank() || token.isBlank() || etag.isBlank()) return false
        val request = Request.Builder()
            .url("${host.trimEnd('/')}/api/sync/content")
            .head()
            .header("X-API-Token", token)
            .header(NOVELS, "1")
            .header("If-None-Match", etag)
            .build()
        return client.newCall(request).await().use { it.code == 304 }
    }
}

/**
 * Tachiyomi Web: whether [manga] was read after what this device knows: [known] has when each chapter (by url) was
 * last read here, or, negative, when its history was removed. History of a chapter it doesn't list can't be applied.
 */
internal fun readSince(manga: BackupManga, known: Map<String, Long>): Boolean {
    val chapters = manga.chapters.mapTo(HashSet()) { it.url }
    return manga.history.any { it.lastRead > abs(known[it.url] ?: 0L) && it.url in chapters }
}

/** Tachiyomi Web: tells the server this app has novels: older ones are never sent them (server/syncyomi.mjs). */
internal const val NOVELS = "X-TW-Novels"

/** Tachiyomi Web: a sync error in plain words; not reaching the server says so. */
fun syncErrorMessage(e: Throwable): String {
    val unreachable = generateSequence(e) { it.cause }.take(5).any {
        it is java.net.UnknownHostException || it is java.net.ConnectException ||
            it is java.net.SocketTimeoutException || it is java.net.NoRouteToHostException ||
            it.message.orEmpty().startsWith("Failed to connect")
    }
    return when {
        unreachable -> "Can't reach your server: no internet connection, or the server is down"
        e is java.io.IOException -> "Connection to your server failed: ${e.message}"
        else -> e.message ?: "Sync failed"
    }
}

/**
 * A chapter finished on another device since the last sync ([lastSync], in seconds), only begun on this one. Versions
 * can't tell: each page turned here adds one, however far the chapter was read elsewhere. One marked unread is at page 0.
 */
internal fun finishedElsewhere(local: BackupChapter, remote: BackupChapter, lastSync: Long): Boolean =
    remote.read && !local.read && local.lastPageRead > 0 && remote.lastModifiedAt > lastSync
