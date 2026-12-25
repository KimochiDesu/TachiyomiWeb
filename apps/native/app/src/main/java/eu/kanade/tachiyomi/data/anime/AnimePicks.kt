package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.content.Context
import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.model.Video
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: what worked last time for each show (its server and quality, and the subtitle language picked),
 * so the next episode starts with them; and the playback speed. Kept on this phone, as the website keeps them
 * in each browser.
 */
object AnimePicks {

    data class Pick(val server: String? = null, val quality: String? = null, val subtitle: String? = null, val audio: String? = null)

    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("anime_player", Context.MODE_PRIVATE) }

    fun get(animeId: String): Pick? {
        val raw = prefs.getString("pick:$animeId", null) ?: return null
        return runCatching {
            val o = JSONObject(raw)
            Pick(
                o.optString("server").takeIf { o.has("server") },
                o.optString("quality").takeIf { o.has("quality") },
                o.optString("subtitle").takeIf { o.has("subtitle") },
                o.optString("audio").takeIf { o.has("audio") },
            )
        }.getOrNull()
    }

    fun save(animeId: String, server: String? = null, quality: String? = null, subtitle: String? = null, audio: String? = null) {
        val old = get(animeId)
        val o = JSONObject()
        (server ?: old?.server)?.let { o.put("server", it) }
        (quality ?: old?.quality)?.let { o.put("quality", it) }
        (subtitle ?: old?.subtitle)?.let { o.put("subtitle", it) }
        (audio ?: old?.audio)?.let { o.put("audio", it) }
        prefs.edit().putString("pick:$animeId", o.toString()).apply()
    }

    /** The next episode starts by itself after a short countdown. */
    var autoplay: Boolean
        get() = prefs.getBoolean("autoplay", true)
        set(value) = prefs.edit().putBoolean("autoplay", value).apply()

    /** Openings and endings are left out by themselves, where their times are known. */
    var autoSkip: Boolean
        get() = prefs.getBoolean("autoSkip", false)
        set(value) = prefs.edit().putBoolean("autoSkip", value).apply()

    var speed: Float
        get() = prefs.getFloat("speed", 1f)
        set(value) = prefs.edit().putFloat("speed", value).apply()

    /**
     * The video to start with: the show's remembered server and quality when it has them, otherwise the first
     * server's preferred video. Lazy servers list their videos when asked (the remembered one first, then in order).
     */
    suspend fun choose(source: AnimeSource, animeId: String, servers: List<AnimeVideos.Server>, onLoaded: (List<AnimeVideos.Server>) -> Unit = {}): Pair<AnimeVideos.Server, Video>? {
        var list = servers
        val remembered = get(animeId)
        suspend fun loadAt(i: Int) {
            val s = list[i]
            if (!s.lazy || s.videos != null) return
            val loaded = AnimeVideos.load(source, s.hoster, s.name)
            list = list.toMutableList().also { it[i] = loaded }
            onLoaded(list)
        }
        if (remembered?.server != null) {
            val i = list.indexOfFirst { it.name == remembered.server }
            if (i >= 0) {
                loadAt(i)
                val vs = list[i].videos.orEmpty()
                val v = vs.firstOrNull { AnimeVideos.label(it) == remembered.quality } ?: vs.firstOrNull { it.preferred } ?: vs.firstOrNull()
                if (v != null) return list[i] to v
            }
        }
        list.firstOrNull { !it.videos.isNullOrEmpty() }?.let { s -> return s to (s.videos!!.firstOrNull { it.preferred } ?: s.videos.first()) }
        for (i in list.indices) {
            if (!list[i].lazy) continue
            loadAt(i)
            list[i].videos?.takeIf { it.isNotEmpty() }?.let { vs -> return list[i] to (vs.firstOrNull { it.preferred } ?: vs.first()) }
        }
        return null
    }
}
