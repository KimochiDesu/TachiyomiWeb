package eu.kanade.tachiyomi.data.anime

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Locale
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

/** A message to or from a Chromecast: Google's CastMessage protobuf, of which only the words are used. */
internal class CastMessage(val from: String, val to: String, val namespace: String, val text: String) {

    /** With its length in front, as it goes over the wire. */
    fun bytes(): ByteArray {
        val out = ByteArrayOutputStream()
        fun varint(n: Int) {
            var v = n
            while (v > 0x7f) {
                out.write(v and 0x7f or 0x80)
                v = v ushr 7
            }
            out.write(v)
        }
        fun number(field: Int, v: Int) {
            varint(field shl 3)
            varint(v)
        }
        fun string(field: Int, v: String) {
            val b = v.toByteArray()
            varint(field shl 3 or 2)
            varint(b.size)
            out.write(b)
        }
        number(1, 0) // version 2.1.0
        string(2, from)
        string(3, to)
        string(4, namespace)
        number(5, 0) // words, not bytes
        string(6, text)
        val b = out.toByteArray()
        return byteArrayOf((b.size ushr 24).toByte(), (b.size ushr 16).toByte(), (b.size ushr 8).toByte(), b.size.toByte()) + b
    }

    companion object {
        /** What a TV says is never this long; anything more isn't a Chromecast. */
        private const val MAX = 1 shl 20

        fun read(input: InputStream): CastMessage {
            val data = DataInputStream(input)
            val size = data.readInt()
            if (size !in 0..MAX) throw EOFException("Not a cast message")
            val b = ByteArray(size).also(data::readFully)
            var at = 0
            fun varint(): Int {
                var v = 0
                var shift = 0
                while (true) {
                    val x = b[at++].toInt()
                    if (shift < 32) v = v or (x and 0x7f shl shift)
                    if (x >= 0) return v
                    shift += 7
                }
            }
            val strings = HashMap<Int, String>()
            while (at < size) {
                val key = varint()
                when (key and 7) {
                    0 -> varint()
                    2 -> {
                        val n = varint()
                        if (n < 0 || n > size - at) throw EOFException("Not a cast message")
                        strings[key ushr 3] = String(b, at, n)
                        at += n
                    }
                    else -> throw EOFException("Not a cast message")
                }
            }
            return CastMessage(strings[2].orEmpty(), strings[3].orEmpty(), strings[4].orEmpty(), strings[6].orEmpty())
        }
    }
}

/**
 * Tachiyomi Web: plays an episode on a Chromecast or a TV with Google Cast. The phone only says what to play; the TV gets
 * the video from your server, as when the website casts (src/lib/cast.ts), so the server needs the anime's extension too.
 * It speaks the TV's own protocol rather than use Google's library, so it works on phones without Google's services.
 */
object TwCast {
    data class Tv(val id: String, val name: String, val host: String, val port: Int)

    /** [at]: when the TV said it was at [time] */
    data class State(
        val tv: Tv, val episode: EpisodeRec, val title: String, val loading: Boolean = true, val paused: Boolean = false, val ended: Boolean = false,
        val time: Double = 0.0, val duration: Double = 0.0, val volume: Double = 1.0, val at: Long = System.currentTimeMillis(),
        /** the languages it has, and which one shows (-1: none) */
        val subtitles: List<String> = emptyList(), val subtitle: Int = -1,
    ) {
        fun now(): Double = (time + if (paused || loading || ended) 0.0 else (System.currentTimeMillis() - at) / 1000.0).let { if (duration > 0) it.coerceAtMost(duration) else it }
    }

    /** What plays on a TV now; null when nothing does. */
    val state = MutableStateFlow<State?>(null)

    /** Why it stopped by itself, until it's shown. */
    val error = MutableStateFlow<String?>(null)

    private const val SERVICE = "_googlecast._tcp"

    /** Google's own player, on every Chromecast */
    private const val PLAYER = "CC1AD845"
    private const val ME = "sender-tw"
    private const val DEVICE = "receiver-0"
    private const val NS = "urn:x-cast:com.google.cast."
    private const val CONNECTION = NS + "tp.connection"
    private const val HEARTBEAT = NS + "tp.heartbeat"
    private const val RECEIVER = NS + "receiver"
    private const val MEDIA = NS + "media"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var link: Link? = null

    /** The TVs on this Wi-Fi, for as long as someone looks. */
    fun tvs(context: Context): Flow<List<Tv>> = callbackFlow {
        val nsd = context.applicationContext.getSystemService(NsdManager::class.java)
        val found = LinkedHashMap<String, Tv>()
        val waiting = ArrayDeque<NsdServiceInfo>()
        var resolving = false
        // Android looks up one at a time
        fun next() {
            val s = synchronized(waiting) {
                if (resolving) return
                waiting.removeFirstOrNull()?.also { resolving = true } ?: return
            }
            @Suppress("DEPRECATION")
            nsd.resolveService(
                s,
                object : NsdManager.ResolveListener {
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        val host = info.host?.hostAddress
                        fun about(key: String) = info.attributes[key]?.let { String(it) }?.ifBlank { null }
                        if (host != null) synchronized(found) { found[info.serviceName] = Tv(about("id") ?: info.serviceName, about("fn") ?: info.serviceName, host, info.port) }
                        done()
                    }
                    override fun onResolveFailed(info: NsdServiceInfo, code: Int) = done()
                    private fun done() {
                        trySend(synchronized(found) { found.values.sortedBy { it.name } })
                        synchronized(waiting) { resolving = false }
                        next()
                    }
                },
            )
        }
        val listener = object : NsdManager.DiscoveryListener {
            override fun onServiceFound(s: NsdServiceInfo) {
                synchronized(waiting) { waiting += s }
                next()
            }
            override fun onServiceLost(s: NsdServiceInfo) {
                trySend(synchronized(found) { found.remove(s.serviceName); found.values.sortedBy { it.name } })
            }
            override fun onDiscoveryStarted(type: String) = Unit
            override fun onDiscoveryStopped(type: String) = Unit
            override fun onStartDiscoveryFailed(type: String, code: Int) { close(IllegalStateException("This phone can't look for TVs now")) }
            override fun onStopDiscoveryFailed(type: String, code: Int) = Unit
        }
        trySend(emptyList())
        nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
        awaitClose { runCatching { nsd.stopServiceDiscovery(listener) } }
    }

    /**
     * Which of [langs] to start with: the one [picked] for this show ("" is none), else English, else the first.
     * The phone's player keeps a pick as "en" or "english" where the source says "English".
     */
    fun subtitleFor(langs: List<String>, picked: String?): Int {
        fun name(s: String) = Locale.forLanguageTag(s).getDisplayLanguage(Locale.ENGLISH).ifBlank { s }.lowercase()
        if (picked == "" || langs.isEmpty()) return -1
        if (picked != null) {
            langs.indexOfFirst { it.equals(picked, ignoreCase = true) }.let { if (it >= 0) return it }
            langs.indexOfFirst { name(it) == name(picked) }.let { if (it >= 0) return it }
        }
        return langs.indexOfFirst { ENGLISH.containsMatchIn(it) }.coerceAtLeast(0)
    }
    private val ENGLISH = Regex("^(en|eng|english)\\b", RegexOption.IGNORE_CASE)

    /** What the TV has to load: the server's video of [server] and [quality] when it has them, else the one it would start with. */
    private suspend fun load(anime: AnimeRec, episode: EpisodeRec, server: String?, quality: String?, from: Double, own: List<Pair<String, String>>, shown: Int): JSONObject {
        val base = "/ext/anime/${anime.source}/"
        suspend fun ask(what: String, body: JSONObject) = TwServer.call(base + what, body)
        val hosters = TwServer.list(base + "videos", JSONObject().put("episode", JSONObject().put("url", episode.url).put("name", episode.name))).sortedByDescending { it.optString("name") == server }
        var token: String? = null
        for (h in hosters) {
            val list = objects(h.optJSONArray("videos")).ifEmpty {
                if (h.optBoolean("lazy")) runCatching { objects(ask("hoster", JSONObject().put("token", h.getString("token"))).optJSONArray("videos")) }.getOrDefault(emptyList()) else emptyList()
            }
            // of the server's own videos it says which one a TV plays
            token = (list.firstOrNull { it.optBoolean("tv") } ?: list.firstOrNull { it.optString("title") == quality } ?: list.firstOrNull { it.optBoolean("preferred") } ?: list.firstOrNull())?.optString("token")
            if (token != null) break
        }
        val play = ask("play", JSONObject().put("token", token ?: error("Your server found no video for this episode")))
        val type = when (play.optString("type")) {
            "hls" -> "application/x-mpegurl"
            "dash" -> "application/dash+xml"
            else -> "video/mp4"
        }
        val inside = objects(play.optJSONArray("subtitles"))
        val subtitles = inside + own.map { (name, url) -> JSONObject().put("lang", name).put("url", url) }
        val subtitle = if (shown >= 0) inside.size + shown else subtitleFor(subtitles.map { it.optString("lang") }, AnimePicks.get(anime.id)?.subtitle)
        val meta = JSONObject().put("metadataType", 0).put("title", anime.title).put("subtitle", AnimeLibrary.label(episode))
        anime.coverUrl?.takeIf { it.startsWith("http") }?.let { meta.put("images", JSONArray().put(JSONObject().put("url", it))) }
        val tracks = JSONArray()
        subtitles.forEachIndexed { i, s ->
            tracks.put(
                JSONObject().put("trackId", i + 1).put("type", "TEXT").put("subtype", "SUBTITLES").put("trackContentType", "text/vtt")
                    .put("trackContentId", AnimeSync.websiteUrl(base + s.getString("url"))).put("name", s.optString("lang")).put("language", s.optString("lang")),
            )
        }
        return JSONObject().put("type", "LOAD").put("autoplay", true).put("currentTime", from).put("activeTrackIds", JSONArray().apply { if (subtitle >= 0) put(subtitle + 1) })
            .put(
                "media",
                JSONObject().put("contentId", AnimeSync.websiteUrl(base + play.getString("url"))).put("contentType", type).put("streamType", "BUFFERED").put("metadata", meta).put("tracks", tracks),
            )
    }

    /** Plays it on [tv]; throws with why it couldn't. [own]: names and addresses of more subtitles, [shown]: which of those shows. */
    suspend fun play(tv: Tv, anime: AnimeRec, episode: EpisodeRec, server: String?, quality: String?, from: Double, own: List<Pair<String, String>> = emptyList(), shown: Int = -1) = withContext(Dispatchers.IO) {
        val what = load(anime, episode, server, quality, from, own, shown)
        val l = link?.takeIf { it.tv.host == tv.host && it.tv.port == tv.port && it.open } ?: run {
            stop()
            Link(tv).also { link = it }
        }
        error.value = null
        state.value = State(
            tv, episode, anime.title, time = from,
            subtitles = objects(what.getJSONObject("media").optJSONArray("tracks")).map { it.optString("name") },
            subtitle = what.getJSONArray("activeTrackIds").optInt(0) - 1,
        )
        runCatching { l.load(what) }.onFailure {
            stop()
            throw it
        }
    }

    fun pause() = media("PAUSE")
    fun resume() = media("PLAY")
    fun seek(to: Double) {
        state.value = state.value?.copy(time = to, at = System.currentTimeMillis())
        media("SEEK", JSONObject().put("currentTime", to))
    }

    /** Shows the subtitles at [index] on the TV (-1: none), and remembers the language for this show. */
    fun subtitle(index: Int) {
        val s = state.value ?: return
        AnimePicks.save(s.episode.animeId, subtitle = s.subtitles.getOrNull(index) ?: "")
        state.value = s.copy(subtitle = index)
        media("EDIT_TRACKS_INFO", JSONObject().put("activeTrackIds", JSONArray().apply { if (index >= 0) put(index + 1) }))
    }
    fun volume(level: Double) {
        val l = link ?: return
        scope.launch { runCatching { l.send(DEVICE, RECEIVER, JSONObject().put("type", "SET_VOLUME").put("volume", JSONObject().put("level", level))) } }
    }

    private fun media(type: String, body: JSONObject = JSONObject()) {
        val l = link ?: return
        scope.launch { runCatching { l.media(type, body) } }
    }

    /** Stops it on the TV too. Where it was is kept. */
    fun stop() {
        val l = link
        link = null
        save()
        state.value = null
        l?.let { scope.launch { it.close(stop = true) } }
    }

    private fun save() {
        val s = state.value ?: return
        val at = if (s.ended) s.duration else s.now()
        if (s.duration > 0 && at > 0) AnimeLibrary.saveProgress(s.episode, at, s.duration)
    }

    private class Link(val tv: Tv) {
        private var socket: Socket? = null
        private var jobs: Job? = null

        @Volatile var open = true
            private set

        /** the player's address on the TV, once it runs */
        private val player = MutableStateFlow<String?>(null)
        private val loaded = MutableStateFlow<String?>(null)
        private var session: String? = null
        private var mediaSession = 0

        @Volatile private var heard = System.currentTimeMillis()
        private var request = 0

        @SuppressLint("CustomX509TrustManager", "TrustAllX509TrustManager")
        private fun connect(): Socket {
            // a Chromecast's certificate is one it made itself, so there's nothing to check it against. This socket goes to
            // the TV that was picked, and only says which video to play.
            val any = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>?, type: String?) = Unit
                override fun checkServerTrusted(chain: Array<X509Certificate>?, type: String?) = Unit
                override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
            }
            val plain = Socket().apply { connect(InetSocketAddress(tv.host, tv.port), 8000) }
            return runCatching {
                val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(any), SecureRandom()) }
                (tls.socketFactory.createSocket(plain, tv.host, tv.port, true) as SSLSocket).apply { startHandshake() }
            }.onFailure { plain.close() }.getOrThrow()
        }

        fun send(to: String, namespace: String, body: JSONObject) {
            val s = socket ?: error("Not connected")
            synchronized(this) {
                if (namespace == RECEIVER || namespace == MEDIA) body.put("requestId", ++request)
                s.getOutputStream().run {
                    write(CastMessage(ME, to, namespace, body.toString()).bytes())
                    flush()
                }
            }
        }

        fun media(type: String, body: JSONObject) = send(player.value ?: error("Nothing plays"), MEDIA, body.put("type", type).put("mediaSessionId", mediaSession))

        suspend fun load(what: JSONObject) {
            if (socket == null) {
                val s = runCatching { connect() }.getOrElse { error("Couldn't connect to ${tv.name}") }
                socket = s
                jobs = scope.launch {
                    launch { listen(s) }
                    launch { keepAlive() }
                }
                send(DEVICE, CONNECTION, JSONObject().put("type", "CONNECT"))
                send(DEVICE, RECEIVER, JSONObject().put("type", "LAUNCH").put("appId", PLAYER))
            }
            val to = withTimeoutOrNull(20_000) { player.first { it != null } } ?: error("${tv.name} didn't answer")
            loaded.value = null
            send(to, MEDIA, what.put("sessionId", session))
            // a TV's player can take 20 seconds to get ready for its first stream, and the server may still be converting
            val how = withTimeoutOrNull(60_000) { loaded.first { it != null } }
            if (how != "ok") error("${tv.name} couldn't play this video. Try another server.")
        }

        private fun listen(s: Socket) {
            try {
                val input = s.getInputStream()
                while (open) got(CastMessage.read(input))
            } catch (e: Exception) {
                lost()
            }
        }

        private suspend fun keepAlive() {
            var n = 0
            while (open) {
                delay(5000)
                if (System.currentTimeMillis() - heard > 20_000) return lost()
                runCatching {
                    send(DEVICE, HEARTBEAT, JSONObject().put("type", "PING"))
                    if (mediaSession != 0) player.value?.let { send(it, MEDIA, JSONObject().put("type", "GET_STATUS")) }
                }.onFailure { return lost() }
                if (++n % 3 == 0 && link === this) save()
            }
        }

        /** The TV went away, or something else plays on it now. */
        private fun lost(why: String = "The connection to ${tv.name} was lost") {
            if (!open) return
            if (link === this) {
                link = null
                save()
                state.value = null
                error.value = why
            }
            close(stop = false)
        }

        fun close(stop: Boolean) {
            if (stop) runCatching { session?.let { send(DEVICE, RECEIVER, JSONObject().put("type", "STOP").put("sessionId", it)) } }
            open = false
            runCatching { socket?.close() }
            jobs?.cancel()
        }

        private fun got(m: CastMessage) {
            heard = System.currentTimeMillis()
            val o = runCatching { JSONObject(m.text) }.getOrNull() ?: return
            val mine = link === this
            when (o.optString("type")) {
                "PING" -> send(m.from, HEARTBEAT, JSONObject().put("type", "PONG"))
                "CLOSE" -> if (m.from == player.value || m.from == DEVICE) lost("${tv.name} stopped playing")
                "LAUNCH_ERROR" -> lost("${tv.name} couldn't start its player")
                "LOAD_FAILED", "LOAD_CANCELLED", "INVALID_REQUEST" -> loaded.value = "failed"
                "RECEIVER_STATUS" -> {
                    val status = o.optJSONObject("status") ?: return
                    status.optJSONObject("volume")?.optDouble("level")?.takeIf { !it.isNaN() }?.let { v -> if (mine) state.value = state.value?.copy(time = state.value!!.now(), at = System.currentTimeMillis(), volume = v) }
                    val app = objects(status.optJSONArray("applications")).find { it.optString("appId") == PLAYER }
                    if (app == null) {
                        if (player.value != null) lost("${tv.name} stopped playing")
                    } else if (player.value == null) {
                        session = app.optString("sessionId")
                        send(app.getString("transportId"), CONNECTION, JSONObject().put("type", "CONNECT"))
                        player.value = app.getString("transportId")
                    }
                }
                "MEDIA_STATUS" -> {
                    val s = objects(o.optJSONArray("status")).firstOrNull() ?: return
                    mediaSession = s.optInt("mediaSessionId", mediaSession)
                    val how = s.optString("playerState")
                    val idle = how == "IDLE"
                    if (idle && s.optString("idleReason") == "ERROR") {
                        if (loaded.value == null) loaded.value = "failed" else lost("${tv.name} couldn't play this video any further. Try another server.")
                        return
                    }
                    if (!idle) loaded.value = "ok"
                    if (!mine) return
                    val now = state.value ?: return
                    val ended = idle && s.optString("idleReason") == "FINISHED"
                    state.value = now.copy(
                        loading = !ended && how != "PLAYING" && how != "PAUSED", paused = how == "PAUSED", ended = ended,
                        time = if (idle) now.time else s.optDouble("currentTime", now.time), at = System.currentTimeMillis(),
                        duration = s.optJSONObject("media")?.optDouble("duration")?.takeIf { it > 0 } ?: now.duration,
                    )
                    if (ended && !now.ended) save()
                }
            }
        }
    }
}
