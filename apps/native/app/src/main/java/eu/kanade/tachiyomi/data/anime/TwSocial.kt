package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: Social in the app (server/social.mjs): people on the server, what they shared with you, sharing
 * a show, chat, and watch parties. Uses this phone's sign-in token, as the anime sync does.
 * While the app is open it keeps a live connection and notifies at once ([TwSocialNotifier]); otherwise a background
 * check does every 15 minutes.
 */
object TwSocial {

    /** the conversation with everyone on the server */
    const val EVERYONE = "everyone"

    data class Person(val id: String, val name: String, val online: Boolean)

    data class Series(
        val sourceId: String,
        val url: String,
        val title: String,
        val thumbnailUrl: String?,
        val author: String?,
        val sourceName: String?,
        val kind: String,
    ) {
        fun toJson(): JSONObject = JSONObject().put("sourceId", sourceId).put("url", url).put("title", title)
            .put("thumbnailUrl", thumbnailUrl).put("author", author).put("sourceName", sourceName).put("kind", kind)

        companion object {
            fun from(o: JSONObject) = Series(
                o.optString("sourceId"), o.optString("url"), o.optString("title"),
                o.optString("thumbnailUrl").ifBlank { null }, o.optString("author").ifBlank { null },
                o.optString("sourceName").ifBlank { null }, o.optString("kind", "manga"),
            )
        }
    }

    data class Message(val id: String, val from: String, val text: String, val at: Long)

    /** [with] is a person's id, or [EVERYONE] */
    data class Conversation(val with: String, val last: Message, val unread: Int)

    data class Share(val id: String, val from: String, val series: Series, val note: String, val at: Long, val seen: Boolean)

    data class PartyEpisode(val url: String, val name: String, val number: Double)
    data class PartyState(val playing: Boolean, val position: Double, val at: Long, val by: String)
    data class PartyMessage(val id: String, val from: String, val text: String, val at: Long)
    data class Party(val id: String, val host: String, val members: List<String>, val series: Series, val episode: PartyEpisode, val state: PartyState)

    sealed interface PartyEvent {
        data class Changed(val party: Party) : PartyEvent
        data class State(val id: String, val episode: PartyEpisode, val state: PartyState) : PartyEvent
        data class Ended(val id: String) : PartyEvent
        data class Chat(val id: String, val message: PartyMessage) : PartyEvent
    }

    data class Snapshot(
        val available: Boolean = false,
        val me: String = "",
        val people: List<Person> = emptyList(),
        val shares: List<Share> = emptyList(),
        val invites: List<Party> = emptyList(),
        val conversations: List<Conversation> = emptyList(),
        /** conversations that don't notify (shared with the website through the server) */
        val mutes: Set<String> = emptySet(),
        /** messages of the conversations opened */
        val threads: Map<String, List<Message>> = emptyMap(),
    )

    /** the conversation on screen: its messages count as read and don't notify */
    @Volatile var openThread: String? = null

    /** how many Social screens are on screen: what they show doesn't notify */
    @Volatile var screens = 0

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val jsonType = "application/json".toMediaType()
    private val client by lazy {
        OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
    }

    private val _state = MutableStateFlow(Snapshot())
    val state: StateFlow<Snapshot> = _state

    private val partyListeners = CopyOnWriteArraySet<(PartyEvent) -> Unit>()
    fun onPartyEvent(fn: (PartyEvent) -> Unit): () -> Unit {
        partyListeners += fn
        return { partyListeners -= fn }
    }

    val enabled get() = AnimeSync.enabled

    fun name(id: String) = _state.value.people.find { it.id == id }?.name ?: "Someone"

    fun title(with: String) = if (with == EVERYONE) "Everyone" else name(with)

    private fun call(method: String, path: String, body: JSONObject? = null): JSONObject {
        val req = AnimeSync.signedRequest("/__social$path")
            .method(method, body?.toString()?.toRequestBody(jsonType) ?: if (method == "POST") "{}".toRequestBody(jsonType) else null)
            .build()
        client.newCall(req).execute().use { r ->
            val text = r.body.string()
            val o = runCatching { JSONObject(text) }.getOrDefault(JSONObject())
            if (!r.isSuccessful) error(o.optString("error").ifBlank { "The server answered ${r.code}" })
            return o
        }
    }

    private fun person(o: JSONObject) =
        Person(o.getString("id"), o.optString("displayName").ifBlank { o.optString("name") }, o.optBoolean("online"))

    private fun share(o: JSONObject) =
        Share(o.getString("id"), o.optString("from"), Series.from(o.getJSONObject("series")), o.optString("note"), o.optLong("at"), o.optBoolean("seen"))

    private fun party(o: JSONObject): Party {
        val e = o.getJSONObject("episode")
        val members = o.optJSONArray("members") ?: JSONArray()
        return Party(
            o.getString("id"), o.optString("host"), (0 until members.length()).map { members.getString(it) },
            Series.from(o.getJSONObject("series")),
            PartyEpisode(e.optString("url"), e.optString("name"), e.optDouble("number", -1.0)),
            state(o.getJSONObject("state")),
        )
    }

    private fun message(o: JSONObject) = Message(o.getString("id"), o.optString("from"), o.optString("text"), o.optLong("at"))

    private fun strings(a: JSONArray?) = if (a == null) emptyList() else (0 until a.length()).map { a.getString(it) }

    private fun state(s: JSONObject) = PartyState(s.optBoolean("playing"), s.optDouble("position", 0.0), s.optLong("at"), s.optString("by"))

    suspend fun load() = withContext(Dispatchers.IO) {
        if (!enabled) {
            _state.value = Snapshot()
            return@withContext
        }
        runCatching {
            val o = call("GET", "/state")
            val people = o.optJSONArray("people") ?: JSONArray()
            val shares = o.optJSONArray("shares") ?: JSONArray()
            val invites = o.optJSONArray("invites") ?: JSONArray()
            val conversations = o.optJSONArray("conversations") ?: JSONArray()
            _state.value = _state.value.copy(
                available = true,
                me = o.optString("me"),
                people = (0 until people.length()).map { person(people.getJSONObject(it)) },
                shares = (0 until shares.length()).map { share(shares.getJSONObject(it)) },
                invites = (0 until invites.length()).map { party(invites.getJSONObject(it)) },
                conversations = (0 until conversations.length()).map {
                    val c = conversations.getJSONObject(it)
                    Conversation(c.getString("with"), message(c.getJSONObject("last")), c.optInt("unread"))
                },
                mutes = strings(o.optJSONArray("mutes")).toSet(),
            )
        }.onFailure { _state.value = _state.value.copy(available = false) }
    }

    // ---------- the live connection (server-sent events), while something on screen needs it ----------

    private var users = 0
    private var events: Job? = null

    @Synchronized
    fun connect() {
        users++
        if (events?.isActive == true || !enabled) return
        events = scope.launch {
            while (isActive && users > 0) {
                runCatching {
                    val req = AnimeSync.signedRequest("/__social/events").header("Accept", "text/event-stream").build()
                    client.newCall(req).execute().use { r ->
                        if (!r.isSuccessful) error("HTTP ${r.code}")
                        val source = r.body.source()
                        while (isActive && users > 0) {
                            val line = source.readUtf8Line() ?: break
                            if (line.startsWith("data:")) runCatching { onEvent(JSONObject(line.removePrefix("data:").trim())) }
                        }
                    }
                }
                if (users > 0) delay(5000)
            }
        }
    }

    @Synchronized
    fun disconnect() {
        users = (users - 1).coerceAtLeast(0)
        if (users == 0) {
            events?.cancel()
            events = null
        }
    }

    private val app get() = Injekt.get<android.app.Application>()

    private fun notifyNew() = scope.launch { runCatching { TwSocialNotifier.check(app) } }

    private fun onEvent(ev: JSONObject) {
        when (ev.optString("type")) {
            // (re)connected: catch up, and tell about anything that came while away
            "hello" -> scope.launch {
                load()
                runCatching { TwSocialNotifier.check(app) }
            }
            "seen" -> scope.launch { load() }
            "mutes" -> _state.value = _state.value.copy(mutes = strings(ev.optJSONArray("mutes")).toSet())
            "read" -> {
                val with = ev.optString("with")
                _state.value = _state.value.copy(conversations = _state.value.conversations.map { if (it.with == with) it.copy(unread = 0) else it })
                TwSocialNotifier.cancel(app, with)
            }
            "message" -> {
                val key = ev.optString("with")
                val m = message(ev.getJSONObject("message"))
                val mine = m.from == _state.value.me
                val watching = openThread == key
                val s = _state.value
                val thread = s.threads[key]
                val old = s.conversations.find { it.with == key }
                _state.value = s.copy(
                    threads = if (thread != null && thread.none { it.id == m.id }) s.threads + (key to thread + m) else s.threads,
                    conversations = listOf(Conversation(key, m, if (mine || watching) 0 else (old?.unread ?: 0) + 1)) + s.conversations.filter { it.with != key },
                )
                // on screen: read
                if (watching && !mine) scope.launch { runCatching { call("GET", "/messages?with=$key") } }
                if (!mine && !watching) notifyNew()
            }
            "presence" -> _state.value = _state.value.copy(
                people = _state.value.people.map { if (it.id == ev.optString("id")) it.copy(online = ev.optBoolean("online")) else it },
            )
            "share" -> {
                val s = share(ev.getJSONObject("share"))
                _state.value = _state.value.copy(shares = listOf(s) + _state.value.shares.filter { it.id != s.id && !(it.from == s.from && it.series.url == s.series.url) })
                notifyNew()
            }
            "party-invite" -> {
                val p = party(ev.getJSONObject("party"))
                _state.value = _state.value.copy(invites = listOf(p) + _state.value.invites.filter { it.id != p.id })
                notifyNew()
            }
            "party" -> partyListeners.forEach { it(PartyEvent.Changed(party(ev.getJSONObject("party")))) }
            "party-state" -> {
                val e = ev.getJSONObject("episode")
                val event = PartyEvent.State(ev.getString("id"), PartyEpisode(e.optString("url"), e.optString("name"), e.optDouble("number", -1.0)), state(ev.getJSONObject("state")))
                partyListeners.forEach { it(event) }
            }
            "party-chat" -> {
                val m = ev.getJSONObject("message")
                val event = PartyEvent.Chat(ev.getString("id"), PartyMessage(m.getString("id"), m.optString("from"), m.optString("text"), m.optLong("at")))
                partyListeners.forEach { it(event) }
            }
            "party-end" -> {
                val id = ev.getString("id")
                _state.value = _state.value.copy(invites = _state.value.invites.filter { it.id != id })
                partyListeners.forEach { it(PartyEvent.Ended(id)) }
            }
        }
    }

    // ---------- actions ----------

    /** A conversation's messages (the last 200); the server counts them as read. */
    suspend fun openMessages(with: String) = withContext(Dispatchers.IO) {
        val a = call("GET", "/messages?with=${java.net.URLEncoder.encode(with, "UTF-8")}").optJSONArray("messages") ?: JSONArray()
        val list = (0 until a.length()).map { message(a.getJSONObject(it)) }
        _state.value = _state.value.copy(
            threads = _state.value.threads + (with to list),
            conversations = _state.value.conversations.map { if (it.with == with) it.copy(unread = 0) else it },
        )
        TwSocialNotifier.cancel(app, with)
    }

    suspend fun sendMessage(to: String, text: String) = withContext(Dispatchers.IO) {
        val m = message(call("POST", "/messages", JSONObject().put("to", to).put("text", text)).getJSONObject("message"))
        val s = _state.value
        val thread = s.threads[to] ?: emptyList()
        if (thread.none { it.id == m.id }) {
            _state.value = s.copy(
                threads = s.threads + (to to thread + m),
                conversations = listOf(Conversation(to, m, 0)) + s.conversations.filter { it.with != to },
            )
        }
    }

    /** Mutes or unmutes a conversation: it still counts as unread, but doesn't notify (here or on the website). */
    suspend fun setMuted(with: String, muted: Boolean) = withContext(Dispatchers.IO) {
        val before = _state.value.mutes
        _state.value = _state.value.copy(mutes = if (muted) before + with else before - with)
        runCatching { call("POST", "/mute", JSONObject().put("with", with).put("muted", muted)) }
            .onSuccess { _state.value = _state.value.copy(mutes = strings(it.optJSONArray("mutes")).toSet()) }
            .onFailure {
                _state.value = _state.value.copy(mutes = before)
                throw it
            }
        if (muted) TwSocialNotifier.cancel(app, with)
    }

    suspend fun share(to: List<String>, series: Series, note: String) = withContext(Dispatchers.IO) {
        call("POST", "/share", JSONObject().put("to", JSONArray(to)).put("items", JSONArray().put(series.toJson())).put("note", note))
    }

    suspend fun markSeen() = withContext(Dispatchers.IO) {
        runCatching { call("POST", "/shares/seen") }
        _state.value = _state.value.copy(shares = _state.value.shares.map { it.copy(seen = true) })
    }

    suspend fun dismiss(id: String) = withContext(Dispatchers.IO) {
        _state.value = _state.value.copy(shares = _state.value.shares.filter { it.id != id })
        runCatching { call("DELETE", "/shares/$id") }
    }

    fun dismissInvite(id: String) {
        _state.value = _state.value.copy(invites = _state.value.invites.filter { it.id != id })
    }

    suspend fun startParty(to: List<String>, series: Series, ep: PartyEpisode, playing: Boolean, position: Double): Party = withContext(Dispatchers.IO) {
        party(
            call(
                "POST",
                "/party",
                JSONObject().put("to", JSONArray(to)).put("series", series.toJson())
                    .put("episode", JSONObject().put("url", ep.url).put("name", ep.name).put("number", ep.number))
                    .put("state", JSONObject().put("playing", playing).put("position", position)),
            ).getJSONObject("party"),
        )
    }

    suspend fun joinParty(id: String): Party = withContext(Dispatchers.IO) {
        dismissInvite(id)
        party(call("POST", "/party/$id/join").getJSONObject("party"))
    }

    fun leaveParty(id: String) {
        scope.launch { runCatching { call("POST", "/party/$id/leave") } }
    }

    suspend fun sendChat(id: String, text: String): PartyMessage = withContext(Dispatchers.IO) {
        val m = call("POST", "/party/$id/chat", JSONObject().put("text", text)).getJSONObject("message")
        PartyMessage(m.getString("id"), m.optString("from"), m.optString("text"), m.optLong("at"))
    }

    fun sendState(id: String, playing: Boolean, position: Double, episode: PartyEpisode? = null) {
        scope.launch {
            runCatching {
                val body = JSONObject().put("playing", playing).put("position", position)
                if (episode != null) body.put("episode", JSONObject().put("url", episode.url).put("name", episode.name).put("number", episode.number))
                call("POST", "/party/$id/state", body)
            }
        }
    }

    /** A show as Social shares it (the website opens it the same way). */
    fun seriesOf(a: AnimeRec) = Series(
        a.sourceId, a.url, a.title, a.thumbnailUrl, a.author,
        AnimeSources.get(a.source)?.let { s -> s.name + if (s.lang.isNotBlank() && s.lang != "all") " (${s.lang.uppercase()})" else "" },
        "anime",
    )

    /** The local episode a party is on: adds the show and loads its episodes when needed. */
    suspend fun partyEpisode(p: Party): EpisodeRec = withContext(Dispatchers.IO) {
        val sourceId = p.series.sourceId.toLongOrNull() ?: error("Unknown source")
        AnimeSources.get(sourceId) ?: error("The anime extension for this show isn't installed")
        val s = eu.kanade.tachiyomi.animesource.model.SAnime.create().apply {
            url = p.series.url
            title = p.series.title
            thumbnail_url = AnimeIds.unwrapCover(p.series.thumbnailUrl)
            author = p.series.author
        }
        val a = AnimeLibrary.upsert(sourceId, s)
        fun find() = AnimeLibrary.db.episodes(a.id).let { list ->
            list.find { it.url == p.episode.url } ?: list.find { p.episode.number >= 0 && it.episodeNumber == p.episode.number }
        }
        find() ?: run {
            AnimeLibrary.refresh(a)
            find()
        } ?: error("This episode isn't in the source's list")
    }
}
