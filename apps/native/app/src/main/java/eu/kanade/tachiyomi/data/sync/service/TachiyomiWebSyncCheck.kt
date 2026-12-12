package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.tachiyomi.network.await
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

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
            .header("If-None-Match", etag)
            .build()
        return client.newCall(request).await().use { it.code == 304 }
    }
}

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
