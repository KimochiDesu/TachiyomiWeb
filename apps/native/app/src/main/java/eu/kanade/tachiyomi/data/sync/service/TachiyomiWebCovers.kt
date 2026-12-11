package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.sync.SyncManager
import okhttp3.CacheControl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import uy.kohesive.injekt.injectLazy

/**
 * Tachiyomi Web: covers through your server, for those this phone can't load itself: from a source that isn't
 * installed here, a cover site that turns phones away, a link without its site. The server has the source,
 * keeps covers it has loaded and sends them card-sized.
 */
object TachiyomiWebCovers {

    private val prefs: SyncPreferences by injectLazy()

    /** The request for [url]'s cover (from source [sourceId]) through your server; null when not signed in to one. */
    fun request(sourceId: Long, url: String): Request? {
        if (prefs.syncService.get() != SyncManager.SyncService.SYNCYOMI.value) return null
        val host = prefs.clientHost.get()
        val token = prefs.clientAPIKey.get()
        if (host.isBlank() || token.isBlank()) return null
        val address = "${TachiyomiWebSignIn.normalizeHost(host)}/ext/sources/$sourceId/cover".toHttpUrlOrNull()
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
