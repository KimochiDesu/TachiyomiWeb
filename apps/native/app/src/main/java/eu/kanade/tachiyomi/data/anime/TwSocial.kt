package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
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

    /** [name] is the display name; [user] the sign-in name; [avatar] the picture's version (0: none) */
    data class Person(val id: String, val name: String, val online: Boolean, val user: String = "", val avatar: Long = 0, val lastSeen: Long = 0, val on: List<String> = emptyList())

    data class Series(
        val sourceId: String,
        val url: String,
        val title: String,
        val thumbnailUrl: String?,
        val author: String?,
        val sourceName: String?,
        /** "manga", "anime" or "book": someone's own books, added by whoever gets them (server/books.mjs) */
        val kind: String,
        /** a book's files on the server, and their size in bytes */
        val books: List<String> = emptyList(),
        val size: Long = 0,
    ) {
        fun toJson(): JSONObject = JSONObject().put("sourceId", sourceId).put("url", url).put("title", title)
            .put("thumbnailUrl", thumbnailUrl).put("author", author).put("sourceName", sourceName).put("kind", kind).put("books", JSONArray(books))

        companion object {
            fun from(o: JSONObject) = Series(
                o.optString("sourceId"), o.optString("url"), o.optString("title"),
                coverUrl(o.optString("thumbnailUrl")), o.optString("author").ifBlank { null },
                o.optString("sourceName").ifBlank { null }, o.optString("kind", "manga"),
                strings(o.optJSONArray("books")), o.optLong("size"),
            )

            /**
             * The cover's own address. What the website shares is its server's cover proxy
             * ("/ext/sources/<id>/cover?url=…", "/ext/anime/…/cover?url=…"), which only a browser on that site can
             * load; the app loads the real cover itself (with the source's headers, or through your server).
             */
            fun coverUrl(stored: String?): String? {
                if (stored.isNullOrBlank()) return null
                if (!stored.startsWith("/ext/")) return stored
                val q = stored.substringAfter("?", "")
                val url = q.split('&').firstOrNull { it.startsWith("url=") }?.removePrefix("url=") ?: return null
                return runCatching { java.net.URLDecoder.decode(url, "UTF-8") }.getOrNull()?.takeIf { it.startsWith("http") }
            }
        }
    }

    /**
     * [mentions]: in Everyone, the people it @mentions; [image]: a picture's id ([imageUrl]); [reactions]: emoji (or
     * the server's own :name:) to who reacted
     */
    /** What a message answers: whose, and how it began (kept with the answer, so it reads on when that one is deleted). */
    data class Reply(val id: String, val from: String, val text: String)

    /** [votes]: who chose it */
    data class PollOption(val text: String, val votes: List<String>)
    data class Poll(val options: List<PollOption>, val closed: Boolean)

    /** A planned watch party: [going] has everyone who answered */
    data class Plan(val series: Series, val time: Long, val going: Map<String, Boolean>)

    /** Guess the cover: it gets clearer with every [step]; the [title] and who had it once it's [done] */
    data class CoverGame(val image: String, val step: Int, val hint: String?, val done: Boolean, val title: String?, val winner: String?)

    /** a part of a badge's drawing, on a 64 x 64 field */
    data class BadgeShape(val path: String, val color: String, val opacity: Float)

    /** [level]: how many of its steps are reached; [reached]: the last of them; [next]: 0 when there's none */
    data class Badge(val art: List<BadgeShape>, val name: String, val what: String, val have: Long, val level: Int, val reached: Long, val next: Long)

    data class Message(
        val id: String,
        val from: String,
        val text: String,
        val at: Long,
        val mentions: List<String> = emptyList(),
        val image: String? = null,
        val reactions: Map<String, List<String>> = emptyMap(),
        val reply: Reply? = null,
        /** a poll: the text is its question */
        val poll: Poll? = null,
        /** a comment on a series, being reported: its thread */
        val commentKey: String? = null,
        val plan: Plan? = null,
        val game: CoverGame? = null,
        /** when it was pinned (0: it isn't), and by whom */
        val pinnedAt: Long = 0,
        val pinnedBy: String = "",
        val edited: Boolean = false,
        val forwarded: Boolean = false,
    ) {
        /** what it says in a list or a notification */
        val preview: String get() = when {
            poll != null -> "Poll: $text"
            else -> TwMarks.plain(text).ifBlank { if (image != null) "Picture" else "" }
        }
    }

    /** A comment on a series; [parent]: the comment it answers (one level deep) */
    data class Comment(
        val id: String,
        val from: String,
        val text: String,
        val at: Long,
        val parent: String? = null,
        val spoiler: Boolean = false,
        val edited: Boolean = false,
        val deleted: Boolean = false,
        val mentions: List<String> = emptyList(),
        val reactions: Map<String, List<String>> = emptyMap(),
    )

    /** A comment in the Comments tab, with its series */
    data class FeedComment(val key: String, val title: String, val kind: String, val cover: String?, val comment: Comment)

    /** One of the server's own emojis, used as :name: */
    data class CustomEmoji(val name: String, val image: String)

    /** A group chat; [owner] runs it: renames it and removes people */
    data class Group(val id: String, val name: String, val owner: String, val members: List<String>)

    /** What an admin has to say to everyone, until it's closed */
    data class Announcement(val id: String, val text: String, val by: String)

    /** [with] is a person's id, a group's or [EVERYONE] */
    /** [theirRead]: when the other person last read it (read receipts; 0 for everyone) */
    data class Conversation(val with: String, val last: Message, val unread: Int, val theirRead: Long = 0, val mentions: Int = 0)

    /** [reaction]: how the person it was sent to answered ("like", "added" or null) */
    data class Share(val id: String, val from: String, val series: Series, val note: String, val at: Long, val seen: Boolean, val reaction: String? = null, val to: String = "")

    data class PartyEpisode(val url: String, val name: String, val number: Double)
    data class PartyState(val playing: Boolean, val position: Double, val at: Long, val by: String)
    data class PartyMessage(val id: String, val from: String, val text: String, val at: Long)
    data class Party(val id: String, val host: String, val members: List<String>, val series: Series, val episode: PartyEpisode, val state: PartyState, val note: String = "")

    sealed interface PartyEvent {
        data class Changed(val party: Party) : PartyEvent
        data class State(val id: String, val episode: PartyEpisode, val state: PartyState) : PartyEvent
        data class Ended(val id: String) : PartyEvent
        data class Chat(val id: String, val message: PartyMessage) : PartyEvent
    }

    data class Snapshot(
        val available: Boolean = false,
        val me: String = "",
        /** a series sent from the website to open here: its title, and when */
        val open: Pair<String, Long>? = null,
        val people: List<Person> = emptyList(),
        val shares: List<Share> = emptyList(),
        val invites: List<Party> = emptyList(),
        /** planned watch parties still to come: the conversation and the message */
        val plans: List<Pair<String, Message>> = emptyList(),
        val conversations: List<Conversation> = emptyList(),
        /** conversations that don't notify (shared with the website through the server) */
        val mutes: Set<String> = emptySet(),
        /** messages of the conversations opened */
        val threads: Map<String, List<Message>> = emptyMap(),
        /** who's typing where: conversation -> (who, until when) */
        val typing: Map<String, Pair<String, Long>> = emptyMap(),
        /** what you recommended (to see how people answered) */
        val sent: List<Share> = emptyList(),
        /** an admin of the server: sees the reports */
        val admin: Boolean = false,
        val openReports: Int = 0,
        /** admins: extensions people asked for that nobody installed or dismissed yet */
        val openExtensionRequests: Int = 0,
        /** the server's own emojis */
        val emojis: List<CustomEmoji> = emptyList(),
        /** your own notes about people (person's id to text), seen only by you; null when the server has none of it */
        val notes: Map<String, String>? = null,
        /** the group chats you're in; null when the server is too old for them */
        val groups: List<Group>? = null,
        val announcement: Announcement? = null,
    )

    /** A report to the admins: about [user], or one of their messages ([message]: id, text, where). */
    data class Report(
        val id: String,
        val from: String,
        val user: String,
        val messageText: String?,
        val inEveryone: Boolean,
        val reason: String,
        val at: Long,
        val status: String,
        val by: String?,
    )

    /** the conversation on screen: its messages count as read and don't notify */
    @Volatile var openThread: String? = null

    /** how many Social screens are on screen: what they show doesn't notify */
    @Volatile var screens = 0

    /** how many readers and players are on screen: other people's messages wait until they're closed */
    @Volatile var immersed = 0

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

    fun group(id: String) = _state.value.groups?.find { it.id == id }

    /** more than two people: everyone, or a group */
    fun shared(with: String) = with == EVERYONE || group(with) != null

    fun title(with: String) = if (with == EVERYONE) "Everyone" else group(with)?.name ?: name(with)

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
        Person(
            o.getString("id"), o.optString("displayName").ifBlank { o.optString("name") }, o.optBoolean("online"),
            o.optString("name"), o.optLong("avatar"), o.optLong("lastSeen"), strings(o.optJSONArray("on")),
        )

    fun person(id: String) = _state.value.people.find { it.id == id }

    /** [on]: "web", "app" or both */
    fun onlineText(on: List<String>) = when {
        on.size == 2 -> "Online on website and app"
        "app" in on -> "Online in the app"
        "web" in on -> "Online on the website"
        else -> "Online"
    }

    /** Where they're online, or when they were last seen ("Seen 5 min ago"), as the website says it */
    fun lastSeenText(p: Person?): String {
        if (p == null) return ""
        if (p.online) return onlineText(p.on)
        if (p.lastSeen <= 0) return "Offline"
        val m = (System.currentTimeMillis() - p.lastSeen) / 60_000
        return when {
            m < 1 -> "Seen just now"
            m < 60 -> "Seen $m min ago"
            m < 24 * 60 -> "Seen ${m / 60} h ago"
            else -> "Seen ${m / (24 * 60)} d ago"
        }
    }

    private fun share(o: JSONObject) =
        Share(
            o.getString("id"), o.optString("from"), Series.from(o.getJSONObject("series")), o.optString("note"), o.optLong("at"), o.optBoolean("seen"),
            o.optString("reaction").takeIf { it == "like" || it == "added" },
            o.optString("to"),
        )

    private fun party(o: JSONObject): Party {
        val e = o.getJSONObject("episode")
        val members = o.optJSONArray("members") ?: JSONArray()
        return Party(
            o.getString("id"), o.optString("host"), (0 until members.length()).map { members.getString(it) },
            Series.from(o.getJSONObject("series")),
            PartyEpisode(e.optString("url"), e.optString("name"), e.optDouble("number", -1.0)),
            state(o.getJSONObject("state")),
            o.optString("note"),
        )
    }

    private fun message(o: JSONObject) = Message(
        o.getString("id"), o.optString("from"), o.optString("text"), o.optLong("at"),
        o.optJSONArray("mentions")?.let { a -> List(a.length()) { a.optString(it) } } ?: emptyList(),
        o.optString("image").ifBlank { null },
        reactions(o.optJSONObject("reactions")),
        o.optJSONObject("reply")?.let { Reply(it.optString("id"), it.optString("from"), it.optString("text")) },
        o.optJSONObject("poll")?.let(::poll),
        plan = o.optJSONObject("plan")?.let(::plan),
        game = o.optJSONObject("game")?.let(::game),
        pinnedAt = o.optJSONObject("pinned")?.optLong("at") ?: 0,
        pinnedBy = o.optJSONObject("pinned")?.optString("by").orEmpty(),
        edited = o.optLong("edited") > 0,
        forwarded = o.optBoolean("forwarded"),
    )

    private fun group(o: JSONObject) = Group(o.getString("id"), o.optString("name"), o.optString("owner"), strings(o.optJSONArray("members")))

    private fun groups(a: JSONArray?) = a?.let { List(it.length()) { i -> group(it.getJSONObject(i)) } }

    private fun announcement(o: JSONObject?) = o?.let { Announcement(it.getString("id"), it.optString("text"), it.optString("by")) }

    private fun seriesList(a: JSONArray?) = a?.let { List(it.length()) { i -> Series.from(it.getJSONObject(i)) } }

    private fun plan(o: JSONObject): Plan {
        val going = o.optJSONObject("going")
        return Plan(Series.from(o.getJSONObject("series")), o.optLong("when"), going?.keys()?.asSequence()?.associateWith { going.optBoolean(it) }.orEmpty())
    }

    private fun game(o: JSONObject) = CoverGame(
        o.optString("image"), o.optInt("step"), o.optString("hint").ifBlank { null }, o.optBoolean("done"),
        o.optString("title").ifBlank { null }, o.optString("winner").ifBlank { null },
    )

    /** what changed about a message: its text, pinned, plan or game */
    private fun patched(m: Message, p: JSONObject): Message {
        var r = m
        if (p.has("pinned")) p.optJSONObject("pinned").let { r = r.copy(pinnedAt = it?.optLong("at") ?: 0, pinnedBy = it?.optString("by").orEmpty()) }
        p.optJSONObject("plan")?.let { r = r.copy(plan = plan(it)) }
        p.optJSONObject("game")?.let { r = r.copy(game = game(it)) }
        if (p.has("text")) r = r.copy(text = p.optString("text"), edited = p.optLong("edited") > 0, mentions = strings(p.optJSONArray("mentions")))
        return r
    }

    private fun poll(o: JSONObject): Poll {
        val a = o.optJSONArray("options") ?: JSONArray()
        return Poll(List(a.length()) { i -> a.getJSONObject(i).let { PollOption(it.optString("text"), strings(it.optJSONArray("votes"))) } }, o.optLong("closed") > 0)
    }

    private fun setPoll(with: String, id: String, p: Poll) {
        val s = _state.value
        s.threads[with]?.let { t -> _state.value = s.copy(threads = s.threads + (with to t.map { if (it.id == id) it.copy(poll = p) else it })) }
    }

    private fun comment(o: JSONObject) = Comment(
        o.getString("id"), o.optString("from"), o.optString("text"), o.optLong("at"),
        o.optString("parent").ifBlank { null },
        o.optBoolean("spoiler"),
        o.has("edited") && o.opt("edited") != false,
        o.has("deleted") && o.opt("deleted") != false,
        strings(o.optJSONArray("mentions")),
        reactions(o.optJSONObject("reactions")),
    )

    private fun notes(o: JSONObject?): Map<String, String>? = o?.keys()?.asSequence()?.associateWith { o.optString(it) }

    private fun reactions(o: JSONObject?): Map<String, List<String>> {
        if (o == null) return emptyMap()
        return o.keys().asSequence().associateWith { k -> o.optJSONArray(k)?.let { a -> List(a.length()) { a.optString(it) } } ?: emptyList() }
            .filterValues { it.isNotEmpty() }
    }

    private fun emojis(a: org.json.JSONArray?): List<CustomEmoji> =
        if (a == null) emptyList() else List(a.length()) { a.getJSONObject(it).let { e -> CustomEmoji(e.optString("name"), e.optString("image")) } }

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
            val plans = o.optJSONArray("plans") ?: JSONArray()
            val sent = o.optJSONArray("sent") ?: JSONArray()
            _state.value = _state.value.copy(
                available = true,
                me = o.optString("me"),
                people = (0 until people.length()).map { person(people.getJSONObject(it)) },
                shares = (0 until shares.length()).map { share(shares.getJSONObject(it)) },
                invites = (0 until invites.length()).map { party(invites.getJSONObject(it)) },
                plans = (0 until plans.length()).map { i -> plans.getJSONObject(i).let { it.getString("with") to message(it.getJSONObject("message")) } },
                conversations = (0 until conversations.length()).map {
                    val c = conversations.getJSONObject(it)
                    Conversation(c.getString("with"), message(c.getJSONObject("last")), c.optInt("unread"), c.optLong("theirRead"), c.optInt("mentions"))
                },
                sent = (0 until sent.length()).map { share(sent.getJSONObject(it)) },
                admin = o.optBoolean("admin"),
                emojis = emojis(o.optJSONArray("emojis")),
                openReports = o.optInt("openReports"),
                openExtensionRequests = o.optInt("openExtensionRequests"),
                mutes = strings(o.optJSONArray("mutes")).toSet(),
                notes = notes(o.optJSONObject("notes")),
                groups = groups(o.optJSONArray("groups")),
                announcement = announcement(o.optJSONObject("announcement")),
                open = o.optJSONObject("open")?.let { it.getJSONObject("series").optString("title") to it.optLong("at") },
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
                            // the read outlives disconnect(): what comes then is for the background check
                            if (!isActive || users == 0) break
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

    /** "Open on your phone", pressed on the website: MainActivity opens it. */
    val toOpen = MutableStateFlow<Series?>(null)

    /** Takes what waits to be opened here: the server gives it once. */
    private fun takeOpen() = scope.launch {
        runCatching { call("POST", "/open/take").optJSONObject("series")?.let { toOpen.value = Series.from(it) } }
        TwSocialNotifier.cancelOpen(app)
    }

    internal fun notifyNew(wait: Long = 0) = scope.launch {
        delay(wait)
        runCatching { TwSocialNotifier.check(app) }
    }

    /** What a player on another of your devices says ([eu.kanade.tachiyomi.ui.more.RemoteScreen]). */
    val remote = kotlinx.coroutines.flow.MutableSharedFlow<JSONObject>(extraBufferCapacity = 32)
    suspend fun sendRemote(msg: JSONObject) = withContext(Dispatchers.IO) { call("POST", "/remote", msg) }

    private fun onEvent(ev: JSONObject) {
        when (ev.optString("type")) {
            "remote" -> remote.tryEmit(ev.getJSONObject("msg"))
            // (re)connected: catch up, and tell about anything that came while away
            "open" -> takeOpen()
            "hello" -> scope.launch {
                takeOpen()
                TwNsfw.load()
                eu.kanade.tachiyomi.data.novel.TwNovels.load()
                eu.kanade.tachiyomi.data.novel.TwBooks.fetch(app)
                load()
                runCatching { TwSocialNotifier.check(app) }
            }
            // a book was added on the website
            "books" -> scope.launch { eu.kanade.tachiyomi.data.novel.TwBooks.fetch(app) }
            "seen" -> scope.launch { load() }
            // added to one, renamed, or out of it: its conversation comes or goes too
            "groups" -> scope.launch {
                load()
                runCatching { TwSocialNotifier.check(app) }
            }
            "announcement" -> {
                _state.value = _state.value.copy(announcement = announcement(ev.optJSONObject("announcement")))
                notifyNew()
            }
            "notes" -> _state.value = _state.value.copy(notes = notes(ev.optJSONObject("notes")))
            "mutes" -> _state.value = _state.value.copy(mutes = strings(ev.optJSONArray("mutes")).toSet())
            "extension-request" -> {
                val r = extensionRequest(ev.getJSONObject("request"))
                if (_state.value.admin) {
                    if (r.status == "open") scope.launch { load() }
                } else if (r.status == "installed" && immersed == 0) {
                    scope.launch(Dispatchers.Main) { runCatching { android.widget.Toast.makeText(app, "${r.name} is installed on the server: you asked for it", android.widget.Toast.LENGTH_LONG).show() } }
                }
            }
            "report" -> {
                _state.value = _state.value.copy(openReports = _state.value.openReports + 1)
                notifyNew()
            }
            "typing" -> {
                val with = ev.optString("with")
                val until = System.currentTimeMillis() + 6000
                _state.value = _state.value.copy(typing = _state.value.typing + (with to (ev.optString("from") to until)))
                scope.launch {
                    delay(6100)
                    val t = _state.value.typing[with]
                    if (t != null && t.second <= System.currentTimeMillis()) _state.value = _state.value.copy(typing = _state.value.typing - with)
                }
            }
            "seen-by" -> {
                val with = ev.optString("with")
                val at = ev.optLong("at")
                _state.value = _state.value.copy(conversations = _state.value.conversations.map { if (it.with == with) it.copy(theirRead = at) else it })
            }
            "share-reaction" -> {
                val id = ev.optString("id")
                val r = ev.optString("reaction").takeIf { it == "like" || it == "added" }
                val s = _state.value
                _state.value = s.copy(
                    shares = s.shares.map { if (it.id == id) it.copy(reaction = r) else it },
                    sent = s.sent.map { if (it.id == id) it.copy(reaction = r) else it },
                )
            }
            "message-reaction" -> {
                val with = ev.optString("with")
                val id = ev.optString("id")
                val r = reactions(ev.optJSONObject("reactions"))
                val s = _state.value
                s.threads[with]?.let { t -> _state.value = s.copy(threads = s.threads + (with to t.map { if (it.id == id) it.copy(reactions = r) else it })) }
            }
            "message-poll" -> setPoll(ev.optString("with"), ev.optString("id"), poll(ev.getJSONObject("poll")))
            "message-changed" -> {
                val with = ev.optString("with")
                val id = ev.optString("id")
                val patch = ev.getJSONObject("patch")
                val s = _state.value
                fun change(m: Message) = if (m.id == id) patched(m, patch) else m
                _state.value = s.copy(
                    threads = s.threads[with]?.let { t -> s.threads + (with to t.map(::change)) } ?: s.threads,
                    plans = s.plans.map { (w, m) -> w to change(m) },
                    conversations = s.conversations.map { if (it.with == with) it.copy(last = change(it.last)) else it },
                )
            }
            "plan-remind" -> TwSocialNotifier.notifyPlan(app, ev.optString("with"), message(ev.getJSONObject("message")))
            "comment" -> {
                putComment(ev.optString("key"), comment(ev.getJSONObject("comment")))
                _commentChanges.value++
            }
            "comment-deleted" -> {
                val id = ev.optString("id")
                changeComments(ev.optString("key")) { list -> list.filter { it.id != id } }
                _commentChanges.value++
            }
            "comment-reaction" -> {
                val id = ev.optString("id")
                val r = reactions(ev.optJSONObject("reactions"))
                changeComments(ev.optString("key")) { list -> list.map { if (it.id == id) it.copy(reactions = r) else it } }
            }
            "emojis" -> _state.value = _state.value.copy(emojis = emojis(ev.optJSONArray("emojis")))
            "message-deleted" -> {
                val with = ev.optString("with")
                val id = ev.optString("id")
                val s = _state.value
                s.threads[with]?.let { t -> _state.value = s.copy(threads = s.threads + (with to t.filter { it.id != id })) }
                scope.launch { load() }
            }
            "party-remind" -> {
                val p = party(ev.getJSONObject("party"))
                TwSocialNotifier.remindNow(app, p.id)
                _state.value = _state.value.copy(invites = listOf(p) + _state.value.invites.filter { it.id != p.id })
                notifyNew()
            }
            "read" -> {
                val with = ev.optString("with")
                _state.value = _state.value.copy(conversations = _state.value.conversations.map { if (it.with == with) it.copy(unread = 0, mentions = 0) else it })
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
                    conversations = listOf(
                        Conversation(
                            key, m, if (mine || watching) 0 else (old?.unread ?: 0) + 1, old?.theirRead ?: 0,
                            if (mine || watching) 0 else (old?.mentions ?: 0) + (if (s.me in m.mentions) 1 else 0),
                        ),
                    ) +
                        s.conversations.filter { it.with != key },
                    // whoever sent it isn't typing any more
                    typing = if (s.typing[key]?.first == m.from) s.typing - key else s.typing,
                )
                if (m.plan != null) scope.launch { load() }
                // on screen: read
                if (watching && !mine) scope.launch { runCatching { call("GET", "/messages?with=$key") } }
                if (!mine && !watching) notifyNew()
            }
            "presence" -> _state.value = _state.value.copy(
                people = _state.value.people.map {
                    if (it.id == ev.optString("id")) it.copy(online = ev.optBoolean("online"), on = strings(ev.optJSONArray("on")), lastSeen = ev.optLong("lastSeen").takeIf { l -> l > 0 } ?: it.lastSeen) else it
                },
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
        val o = call("GET", "/messages?with=${java.net.URLEncoder.encode(with, "UTF-8")}")
        val a = o.optJSONArray("messages") ?: JSONArray()
        val list = (0 until a.length()).map { message(a.getJSONObject(it)) }
        val read = o.optLong("read")
        _state.value = _state.value.copy(
            threads = _state.value.threads + (with to list),
            conversations = _state.value.conversations.map { if (it.with == with) it.copy(unread = 0, mentions = 0, theirRead = maxOf(it.theirRead, read)) else it },
        )
        TwSocialNotifier.cancel(app, with)
    }

    /** [replyTo]: the id of the message (in the same conversation) this one answers */
    suspend fun sendMessage(to: String, text: String, image: String? = null, replyTo: String? = null, poll: List<String>? = null) = withContext(Dispatchers.IO) {
        val body = JSONObject().put("to", to).put("text", text).put("image", image).put("replyTo", replyTo).put("poll", poll?.let { JSONArray(it) })
        val m = message(call("POST", "/messages", body).getJSONObject("message"))
        val s = _state.value
        val thread = s.threads[to] ?: emptyList()
        if (thread.none { it.id == m.id }) {
            _state.value = s.copy(
                threads = s.threads + (to to thread + m),
                conversations = listOf(Conversation(to, m, 0, s.conversations.find { it.with == to }?.theirRead ?: 0)) + s.conversations.filter { it.with != to },
            )
        }
    }

    /** The address of a picture sent in chat (or of a server emoji), and the header that lets the app load it. */
    fun imageUrl(id: String): Pair<String, Map<String, String>> {
        val req = AnimeSync.signedRequest("/__social/images/$id").build()
        return req.url.toString() to req.headers.toMap()
    }

    /** A picture's bytes (to save it). */
    suspend fun imageBytes(id: String): ByteArray? = withContext(Dispatchers.IO) {
        runCatching {
            client.newCall(AnimeSync.signedRequest("/__social/images/$id").build()).execute().use { r -> if (r.isSuccessful) r.body.bytes() else null }
        }.getOrNull()
    }

    fun emojiImage(name: String): String? = _state.value.emojis.find { it.name == name }?.image

    /** Uploads a picture to send (the caller makes big photos smaller first): its id. */
    suspend fun uploadImage(bytes: ByteArray): String = withContext(Dispatchers.IO) {
        val req = AnimeSync.signedRequest("/__social/images")
            .post(bytes.toRequestBody("application/octet-stream".toMediaType()))
            .build()
        client.newCall(req).execute().use { r ->
            val o = runCatching { JSONObject(r.body.string()) }.getOrDefault(JSONObject())
            if (!r.isSuccessful) error(o.optString("error").ifBlank { "The server answered ${r.code}" })
            o.getString("id")
        }
    }

    /** Admins: a new emoji of the server, used as :[name]: (the picture already made emoji-sized). */
    suspend fun addEmoji(name: String, bytes: ByteArray) = withContext(Dispatchers.IO) {
        val image = uploadImage(bytes)
        val o = call("POST", "/emojis", JSONObject().put("name", name).put("image", image))
        _state.value = _state.value.copy(emojis = emojis(o.optJSONArray("emojis")))
    }

    /** Adds or takes back a reaction to a message. */
    suspend fun reactToMessage(with: String, id: String, emoji: String) = withContext(Dispatchers.IO) {
        val r = reactions(call("POST", "/messages/$id/react", JSONObject().put("with", with).put("emoji", emoji)).optJSONObject("reactions"))
        val s = _state.value
        s.threads[with]?.let { t -> _state.value = s.copy(threads = s.threads + (with to t.map { if (it.id == id) it.copy(reactions = r) else it })) }
    }

    /** Votes for an option of a poll (null: takes the vote back). */
    suspend fun votePoll(with: String, id: String, option: Int?) = withContext(Dispatchers.IO) {
        setPoll(with, id, poll(call("POST", "/messages/$id/vote", JSONObject().put("with", with).put("option", option ?: JSONObject.NULL)).getJSONObject("poll")))
    }

    suspend fun closePoll(with: String, id: String) = withContext(Dispatchers.IO) {
        setPoll(with, id, poll(call("POST", "/messages/$id/close", JSONObject().put("with", with)).getJSONObject("poll")))
    }

    // what these change comes back over the live connection ("message", "message-changed")
    suspend fun pin(with: String, id: String, pinned: Boolean) {
        withContext(Dispatchers.IO) { call("POST", "/messages/$id/pin", JSONObject().put("with", with).put("pinned", pinned)) }
    }

    /** Answers a planned watch party (null: takes the answer back). */
    suspend fun answerPlan(with: String, id: String, going: Boolean?) {
        withContext(Dispatchers.IO) { call("POST", "/messages/$id/going", JSONObject().put("with", with).put("going", going ?: JSONObject.NULL)) }
    }

    suspend fun planParty(to: String, a: AnimeRec, time: Long, note: String) {
        withContext(Dispatchers.IO) { call("POST", "/plan", JSONObject().put("to", to).put("series", seriesOf(a).toJson()).put("when", time).put("note", note)) }
    }

    /** Sends a message on to another conversation: its words and picture, without who wrote it. */
    suspend fun forward(with: String, id: String, to: String) {
        withContext(Dispatchers.IO) { call("POST", "/forward", JSONObject().put("with", with).put("id", id).put("to", to)) }
    }

    /** Guess the cover: a blurred one from someone's library, for everyone in the conversation. */
    suspend fun startGame(to: String) {
        withContext(Dispatchers.IO) { call("POST", "/game", JSONObject().put("to", to)) }
    }

    /** Someone's badges; none from an older server. */
    suspend fun badges(id: String): List<Badge> = withContext(Dispatchers.IO) {
        val a = runCatching { call("GET", "/badges/$id").optJSONArray("badges") }.getOrNull() ?: JSONArray()
        List(a.length()) { i ->
            val o = a.getJSONObject(i)
            val level = o.optInt("level")
            val art = o.optJSONArray("art") ?: JSONArray()
            val shapes = List(art.length()) { art.getJSONArray(it).let { s -> BadgeShape(s.getString(0), s.getString(1), s.getDouble(2).toFloat()) } }
            Badge(shapes, o.optString("name"), o.optString("what"), o.optLong("have"), level, o.getJSONArray("levels").optLong((level - 1).coerceAtLeast(0)), o.optLong("next"))
        }
    }

    /** Changes the text of one of your messages; everyone sees that it was edited. */
    suspend fun editMessage(with: String, id: String, text: String) {
        withContext(Dispatchers.IO) { call("PATCH", "/messages/$id", JSONObject().put("with", with).put("text", text)) }
    }

    /** A new group chat with these people: its id. */
    suspend fun makeGroup(name: String, members: List<String>): String = withContext(Dispatchers.IO) {
        val id = call("POST", "/groups", JSONObject().put("name", name).put("members", JSONArray(members))).getJSONObject("group").getString("id")
        load()
        id
    }

    suspend fun changeGroup(id: String, name: String? = null, add: List<String>? = null, remove: List<String>? = null) = withContext(Dispatchers.IO) {
        call("POST", "/groups/${q(id)}", JSONObject().put("name", name).put("add", add?.let { JSONArray(it) }).put("remove", remove?.let { JSONArray(it) }))
        load()
    }

    /** Covers guessed, best first: who and how many. */
    suspend fun scores(): List<Pair<String, Int>> = withContext(Dispatchers.IO) {
        val a = call("GET", "/scores").optJSONArray("scores") ?: JSONArray()
        List(a.length()) { i -> a.getJSONObject(i).let { it.getString("id") to it.optInt("wins") } }
    }

    /** What someone shows on their profile; null from an older server. */
    suspend fun favorites(id: String): List<Series>? = withContext(Dispatchers.IO) {
        runCatching { seriesList(call("GET", "/badges/$id").optJSONArray("favorites")) }.getOrNull()
    }

    suspend fun setFavorites(list: List<Series>): List<Series> = withContext(Dispatchers.IO) {
        seriesList(call("POST", "/favorites", JSONObject().put("series", JSONArray().apply { list.forEach { put(it.toJson()) } })).optJSONArray("favorites")).orEmpty()
    }

    /** Closed here is closed on all your devices. */
    fun closeAnnouncement(id: String) {
        _state.value = _state.value.copy(announcement = null)
        TwSocialNotifier.cancelAnnouncement(app)
        scope.launch { runCatching { call("POST", "/announcement/seen", JSONObject().put("id", id)) } }
    }

    /** Deletes one of your messages, for everyone. */
    suspend fun deleteMessage(with: String, id: String) = withContext(Dispatchers.IO) {
        call("DELETE", "/messages/$id?with=${java.net.URLEncoder.encode(with, "UTF-8")}")
        val s = _state.value
        s.threads[with]?.let { t -> _state.value = s.copy(threads = s.threads + (with to t.filter { it.id != id })) }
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

    /** Your private note about someone, on all your devices; empty takes it away. Saved even if the screen closes. */
    fun setNote(user: String, text: String, done: (Throwable?) -> Unit = {}) {
        scope.launch {
            val r = runCatching { call("POST", "/note", JSONObject().put("user", user).put("text", text)) }
            r.onSuccess { _state.value = _state.value.copy(notes = notes(it.optJSONObject("notes"))) }
            withContext(Dispatchers.Main) { done(r.exceptionOrNull()) }
        }
    }

    private var typingSent = 0L

    /** While writing: the other person sees "typing…" (at most every 3 seconds). */
    fun sendTyping(to: String) {
        val now = System.currentTimeMillis()
        if (now - typingSent < 3000) return
        typingSent = now
        scope.launch { runCatching { call("POST", "/typing", JSONObject().put("to", to)) } }
    }

    /** Answer a recommendation: "like" or "added" (null takes it back); the person who sent it sees it. */
    suspend fun react(id: String, reaction: String?) = withContext(Dispatchers.IO) {
        val before = _state.value.shares
        _state.value = _state.value.copy(shares = before.map { if (it.id == id) it.copy(reaction = reaction, seen = true) else it })
        runCatching { call("POST", "/shares/$id/react", JSONObject().put("reaction", reaction ?: JSONObject.NULL)) }
            .onFailure {
                _state.value = _state.value.copy(shares = before)
                throw it
            }
    }

    private fun report(o: JSONObject): Report {
        val m = o.optJSONObject("message")
        return Report(
            o.getString("id"), o.optString("from"), o.optString("user"), m?.optString("text"), m?.optString("conversation") == EVERYONE,
            o.optString("reason"), o.optLong("at"), o.optString("status"), o.optString("by").ifBlank { null },
        )
    }

    /** Admins: the reports, newest first. */
    suspend fun reports(): List<Report> = withContext(Dispatchers.IO) {
        val a = call("GET", "/reports").optJSONArray("reports") ?: JSONArray()
        (0 until a.length()).map { report(a.getJSONObject(it)) }
    }

    /** Admins: "delete-message", "resolve" or "dismiss". */
    suspend fun actOnReport(id: String, action: String): Report = withContext(Dispatchers.IO) {
        val r = report(call("POST", "/reports/$id", JSONObject().put("action", action)).getJSONObject("report"))
        load()
        r
    }

    /** Someone asking the server's admins to install an extension there (only admins may; the website uses it). */
    data class ExtensionRequest(
        val id: String,
        val kind: String,
        val pkg: String,
        val name: String,
        val lang: String,
        val version: String,
        val iconUrl: String,
        val repoUrl: String,
        val at: Long,
        val status: String,
        val asked: Int,
        /** admins: who asked, and what they wrote */
        val by: List<String>,
        val notes: Map<String, String>,
        /** others: whether you asked */
        val mine: Boolean,
    )

    private fun extensionRequest(o: JSONObject): ExtensionRequest {
        val notes = o.optJSONObject("notes")
        return ExtensionRequest(
            o.getString("id"), o.optString("kind"), o.optString("pkg"), o.optString("name"), o.optString("lang"), o.optString("version"),
            o.optString("iconUrl"), o.optString("repoUrl"), o.optLong("at"), o.optString("status"), o.optInt("asked", 1),
            strings(o.optJSONArray("by")), notes?.keys()?.asSequence()?.associateWith { notes.optString(it) }.orEmpty(), o.optBoolean("mine"),
        )
    }

    /** Admins: every request, open ones first. Others: their own. */
    suspend fun extensionRequests(): List<ExtensionRequest> = withContext(Dispatchers.IO) {
        val a = call("GET", "/extension-requests").optJSONArray("requests") ?: JSONArray()
        (0 until a.length()).map { extensionRequest(a.getJSONObject(it)) }
    }

    /** Ask the admins to install an extension on the server, from the repo at [repoUrl]. */
    suspend fun requestExtension(anime: Boolean, pkg: String, name: String, lang: String, version: String, iconUrl: String?, repoUrl: String, note: String) =
        withContext(Dispatchers.IO) {
            val body = JSONObject().put("kind", if (anime) "anime" else "manga").put("pkg", pkg).put("name", name).put("lang", lang)
                .put("version", version).put("repoUrl", repoUrl).put("note", note)
            if (!iconUrl.isNullOrBlank()) body.put("iconUrl", iconUrl)
            extensionRequest(call("POST", "/extension-requests", body).getJSONObject("request"))
        }

    /** Admins: "installed" or "dismiss". Others: "withdraw" (takes back their request). */
    suspend fun actOnExtensionRequest(id: String, action: String) = withContext(Dispatchers.IO) {
        call("POST", "/extension-requests/$id", JSONObject().put("action", action))
        load()
    }

    // ---------- comments on a series: one thread per title, whatever the source, shared with the website ----------

    private val _comments = MutableStateFlow<Map<String, List<Comment>>>(emptyMap())

    /** the threads opened, kept current by the live connection */
    val comments: StateFlow<Map<String, List<Comment>>> = _comments

    private val _commentChanges = MutableStateFlow(0)

    /** goes up with every comment written, edited or deleted anywhere */
    val commentChanges: StateFlow<Int> = _commentChanges

    private fun changeComments(key: String, change: (List<Comment>) -> List<Comment>) =
        _comments.update { all -> all[key]?.let { all + (key to change(it)) } ?: all }

    private fun putComment(key: String, c: Comment) =
        changeComments(key) { list -> if (list.any { it.id == c.id }) list.map { if (it.id == c.id) c else it } else list + c }

    private fun q(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    /** Loads a series' comments: its thread's key. */
    suspend fun loadComments(kind: String, title: String): String = withContext(Dispatchers.IO) {
        val o = call("GET", "/comments?kind=${q(kind)}&title=${q(title)}")
        val list = o.optJSONArray("comments") ?: JSONArray()
        val key = o.getString("key")
        _comments.update { it + (key to List(list.length()) { i -> comment(list.getJSONObject(i)) }) }
        key
    }

    suspend fun postComment(kind: String, title: String, series: JSONObject?, text: String, parent: String?, spoiler: Boolean) = withContext(Dispatchers.IO) {
        val o = call(
            "POST", "/comments",
            JSONObject().put("kind", kind).put("title", title).put("series", series).put("text", text).put("parent", parent).put("spoiler", spoiler),
        )
        putComment(o.getString("key"), comment(o.getJSONObject("comment")))
    }

    suspend fun editComment(key: String, id: String, text: String, spoiler: Boolean) = withContext(Dispatchers.IO) {
        putComment(key, comment(call("PATCH", "/comments/${q(id)}", JSONObject().put("key", key).put("text", text).put("spoiler", spoiler)).getJSONObject("comment")))
    }

    /** The server's event takes it off the screen, or leaves "deleted" in its place when it has answers. */
    suspend fun deleteComment(key: String, id: String) = withContext(Dispatchers.IO) {
        call("DELETE", "/comments/${q(id)}?key=${q(key)}")
    }

    suspend fun reactToComment(key: String, id: String, emoji: String) = withContext(Dispatchers.IO) {
        val r = reactions(call("POST", "/comments/${q(id)}/react", JSONObject().put("key", key).put("emoji", emoji)).optJSONObject("reactions"))
        changeComments(key) { list -> list.map { if (it.id == id) it.copy(reactions = r) else it } }
    }

    /** The newest comments on every series. */
    suspend fun commentFeed(): List<FeedComment> = withContext(Dispatchers.IO) {
        val a = call("GET", "/comments/feed").optJSONArray("comments") ?: JSONArray()
        List(a.length()) { i ->
            val o = a.getJSONObject(i)
            FeedComment(
                o.optString("key"), o.optString("title"), o.optString("kind", "manga"),
                if (o.isNull("thumbnailUrl")) null else Series.coverUrl(o.optString("thumbnailUrl")), comment(o.getJSONObject("comment")),
            )
        }
    }

    /** Tell the server's admins about an account, or one of its messages. */
    suspend fun report(user: String, reason: String, message: Message? = null) = withContext(Dispatchers.IO) {
        val body = JSONObject().put("user", user).put("reason", reason)
        if (message?.commentKey != null) body.put("comment", message.id).put("commentKey", message.commentKey) else if (message != null) body.put("message", message.id)
        call("POST", "/report", body)
    }

    /** An invite you can't take now: hidden, and back (with a notification) in [minutes], if the party's still on. */
    suspend fun remindParty(id: String, minutes: Int = 10) = withContext(Dispatchers.IO) {
        call("POST", "/party/$id/remind", JSONObject().put("minutes", minutes))
        TwSocialNotifier.remindLater(app, id, System.currentTimeMillis() + minutes * 60_000L)
        dismissInvite(id)
    }

    suspend fun share(to: List<String>, series: Series, note: String) = share(to, listOf(series), note)

    /** Sends series (manga or anime, up to 50) to people: they show up under For you for them. */
    suspend fun share(to: List<String>, items: List<Series>, note: String) = withContext(Dispatchers.IO) {
        val list = JSONArray()
        items.take(50).forEach { list.put(it.toJson()) }
        call("POST", "/share", JSONObject().put("to", JSONArray(to)).put("items", list).put("note", note))
        load()
    }

    /** A manga as Social shares it: the website opens it with the same source and address. */
    fun seriesOf(m: tachiyomi.domain.manga.model.Manga): Series {
        val source = Injekt.get<tachiyomi.domain.source.service.SourceManager>().get(m.source)
        return Series(
            m.source.toString(), m.url, m.title, m.thumbnailUrl, m.author,
            source?.let { s -> s.name + if (s.lang.isNotBlank() && s.lang != "all") " (${s.lang.uppercase()})" else "" },
            "manga",
        )
    }

    /**
     * A recommended manga in this phone's library database (added if needed, not to the library itself), to open it;
     * null when its extension isn't installed here.
     */
    suspend fun localManga(series: Series): Long? = withContext(Dispatchers.IO) {
        val sourceId = series.sourceId.toLongOrNull() ?: return@withContext null
        val here = Injekt.get<tachiyomi.domain.manga.interactor.GetManga>().await(series.url, sourceId)
        // what's in the library opens without its extension too
        if (here?.favorite == true) return@withContext here.id
        val source = Injekt.get<tachiyomi.domain.source.service.SourceManager>().get(sourceId)
        if (source == null || source is tachiyomi.domain.source.model.StubSource) return@withContext null
        here?.let { return@withContext it.id }
        Injekt.get<tachiyomi.domain.manga.interactor.NetworkToLocalManga>()(
            tachiyomi.domain.manga.model.Manga.create().copy(
                url = series.url,
                ogTitle = series.title,
                source = sourceId,
                ogThumbnailUrl = series.thumbnailUrl?.takeIf { it.startsWith("http") },
            ),
        ).id
    }

    suspend fun markSeen() = withContext(Dispatchers.IO) {
        runCatching { call("POST", "/shares/seen") }
        _state.value = _state.value.copy(shares = _state.value.shares.map { it.copy(seen = true) })
    }

    suspend fun dismiss(id: String) = withContext(Dispatchers.IO) {
        _state.value = _state.value.copy(shares = _state.value.shares.filter { it.id != id })
        runCatching { call("DELETE", "/shares/$id") }
    }

    /** Takes back something you recommended: it's gone from their For you too. */
    suspend fun takeBack(id: String) = withContext(Dispatchers.IO) {
        _state.value = _state.value.copy(sent = _state.value.sent.filter { it.id != id })
        runCatching { call("DELETE", "/shares/$id") }
    }

    fun dismissInvite(id: String) {
        _state.value = _state.value.copy(invites = _state.value.invites.filter { it.id != id })
    }

    suspend fun startParty(to: List<String>, series: Series, ep: PartyEpisode, playing: Boolean, position: Double, note: String = ""): Party = withContext(Dispatchers.IO) {
        party(
            call(
                "POST",
                "/party",
                JSONObject().put("to", JSONArray(to)).put("series", series.toJson())
                    .put("episode", JSONObject().put("url", ep.url).put("name", ep.name).put("number", ep.number))
                    .put("state", JSONObject().put("playing", playing).put("position", position))
                    .put("note", note),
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
    suspend fun partyEpisode(p: Party): EpisodeRec = episodeOf(p.series) { list ->
        list.find { it.url == p.episode.url } ?: list.find { p.episode.number >= 0 && it.episodeNumber == p.episode.number }
    } ?: error("This episode isn't in the source's list")

    /** Your next episode of a planned party's show. */
    suspend fun planEpisode(p: Plan): EpisodeRec =
        episodeOf(p.series) { list -> AnimeLibrary.nextEpisode(list) ?: list.maxByOrNull { it.sourceOrder } } ?: error("This source has no episodes of it")

    private suspend fun episodeOf(series: Series, pick: (List<EpisodeRec>) -> EpisodeRec?): EpisodeRec? = withContext(Dispatchers.IO) {
        val sourceId = series.sourceId.toLongOrNull() ?: error("Unknown source")
        AnimeSources.get(sourceId) ?: error("The anime extension for this show isn't installed")
        val s = eu.kanade.tachiyomi.animesource.model.SAnime.create().apply {
            url = series.url
            title = series.title
            thumbnail_url = AnimeIds.unwrapCover(series.thumbnailUrl)
            author = series.author
        }
        val a = AnimeLibrary.upsert(sourceId, s)
        pick(AnimeLibrary.db.episodes(a.id)) ?: run {
            AnimeLibrary.refresh(a)
            pick(AnimeLibrary.db.episodes(a.id))
        }
    }
}
