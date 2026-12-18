package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.sync.SyncManager
import okhttp3.CacheControl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import uy.kohesive.injekt.injectLazy

/**
 * Tachiyomi Web: covers through your server. The server has the sources, keeps the covers it has loaded (one copy
 * for all its accounts) and sends them card-sized; it also gets the ones this phone can't load itself (a source not
 * installed here, a cover site that turns phones away, a link without its site).
 */
object TachiyomiWebCovers {

    /** Until when the server is taken as unreachable for covers (after a failed connection). */
    @Volatile
    var unreachableUntil = 0L

    private val prefs: SyncPreferences by injectLazy()

    /** The request for [url]'s cover (from source [sourceId]) through your server; null when not signed in to one. */
    fun request(sourceId: Long, url: String): Request? = request("sources", sourceId, url)

    /** The same for an anime source's cover. */
    fun animeRequest(sourceId: Long, url: String): Request? = request("anime", sourceId, url)

    private fun request(kind: String, sourceId: Long, url: String): Request? {
        if (prefs.syncService.get() != SyncManager.SyncService.SYNCYOMI.value) return null
        val host = prefs.clientHost.get()
        val token = prefs.clientAPIKey.get()
        if (host.isBlank() || token.isBlank()) return null
        val address = "${TachiyomiWebSignIn.normalizeHost(host)}/ext/$kind/$sourceId/cover".toHttpUrlOrNull()
            ?.newBuilder()
            ?.addQueryParameter("url", url)
            ?.build()
            ?: return null
        return Request.Builder()
            .url(address)
            .header("X-API-Token", token)
            .cacheControl(CacheControl.Builder().noStore().build())
            .build()
    }
}
