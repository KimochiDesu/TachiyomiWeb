package eu.kanade.tachiyomi.data.anime

import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebSignIn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import logcat.LogPriority
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import tachiyomi.core.common.util.system.logcat
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: syncs the app's anime library with the website through the server's sync (server/sync.mjs),
 * signed in with this phone's account token. Only the anime tables travel this way; manga keep syncing
 * through SyncYomi (server/syncyomi.mjs).
 *
 * What goes up follows the website's rules (src/lib/sync.ts: buildChanges): an anime in the library or
 * watched, and episodes with progress, with the records they need ("ensured") so the server can make them.
 */
object AnimeSync {

    private const val ENSURE_TS = 1L
    private const val BATCH = 2000
    private const val MAX_CHANGES = 4000
    private val TABLES = listOf("anime", "episodes", "animeHistory", "animeCategories")
    private val JSON = "application/json".toMediaType()

    private val prefs get() = Injekt.get<SyncPreferences>()
    private val db get() = AnimeLibrary.db
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS)
            .build()
    }

    /** Signed in to a Tachiyomi Web account: then the anime library syncs. */
    val enabled: Boolean get() = prefs.clientHost.get().isNotBlank() && prefs.clientAPIKey.get().isNotBlank()

    private val clientId: String
        get() = db.meta("client") ?: UUID.randomUUID().toString().also { db.setMeta("client", it) }

    sealed interface State {
        data object Idle : State
        data object Syncing : State
        data class Failed(val message: String) : State
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state.asStateFlow()

    private fun host() = TachiyomiWebSignIn.normalizeHost(prefs.clientHost.get())

    private fun request(path: String) = Request.Builder()
        .url(host() + path)
        .header("X-API-Token", prefs.clientAPIKey.get())
        .header("X-Sync-Client", clientId)
        .header("Accept", "application/json")

    /** A page of this phone's Tachiyomi Web server, to open in the browser. */
    fun websiteUrl(path: String) = host() + path

    /** A request to this phone's Tachiyomi Web server, signed in with its account token (Social uses it too). */
    fun signedRequest(path: String): Request.Builder = request(path)

    private class HttpError(val code: Int, message: String) : Exception(message)

    private fun post(body: JsonObject): JsonObject {
        val req = request("/sync").post(body.toString().toRequestBody(JSON)).build()
        client.newCall(req).execute().use { r ->
            val text = r.body.string()
            val obj = runCatching { animeJson.parseToJsonElement(text).jsonObject }.getOrNull()
            if (!r.isSuccessful || obj == null) {
                val msg = obj?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: if (r.code == 401) "Sign in again (Settings → Data and storage → Sync)" else "The server answered HTTP ${r.code}"
                throw HttpError(r.code, msg)
            }
            return obj
        }
    }

    private fun status(): JsonObject {
        client.newCall(request("/sync/status").get().build()).execute().use { r ->
            if (!r.isSuccessful) throw HttpError(r.code, "The server answered HTTP ${r.code}")
            return animeJson.parseToJsonElement(r.body.string()).jsonObject
        }
    }

    // ---------- changes ----------

    private fun change(t: String, id: String, op: String, ts: Long, fields: JsonObject? = null, full: Boolean = false) =
        buildJsonObject {
            put("t", t)
            // category ids are numbers, as on the website
            if (t == "animeCategories" && id.toLongOrNull() != null) put("id", id.toLong()) else put("id", id)
            put("op", op)
            put("ts", ts)
            if (fields != null) put("fields", fields)
            if (full) put("full", true)
        }

    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: 0.0
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull

    private class Builder {
        val changes = ArrayList<JsonObject>()
        private val ensured = HashSet<String>()

        fun ensure(t: AnimeDb.Table, id: String?, rec: JsonObject?) {
            if (id == null || rec == null || !ensured.add(t.key + "\u0000" + id)) return
            changes += change(t.key, id, "put", ENSURE_TS, rec, full = true)
        }
    }

    /** Turns outbox entries into changes, leaving out what the website doesn't need (as it does). */
    private fun build(list: List<AnimeDb.Pending>): List<JsonObject> {
        val b = Builder()
        val progress = setOf("seen", "bookmark", "lastSecondSeen")
        for (p in list) {
            if (p.op == "del") {
                b.changes += change(p.t.key, p.id, "del", p.ts)
                continue
            }
            val rec = db.raw(p.t, p.id) ?: continue
            when (p.t) {
                AnimeDb.Table.ANIME -> {
                    val fav = (rec["favorite"] as? JsonPrimitive)?.intOrNull == 1
                    val keep = fav || db.hasHistory(p.id) || p.fields?.contains("favorite") == true
                    if (!keep) continue
                    if (fav && p.fields?.contains("favorite") == true) {
                        // just added to the library: its episodes go up too
                        db.all(AnimeDb.Table.EPISODES).filter { it.str("animeId") == p.id }
                            .forEach { b.ensure(AnimeDb.Table.EPISODES, it.str("id"), it) }
                    }
                    b.ensure(AnimeDb.Table.ANIME, p.id, rec)
                }
                AnimeDb.Table.EPISODES -> {
                    val parentId = rec.str("animeId")
                    val parent = parentId?.let { db.raw(AnimeDb.Table.ANIME, it) }
                    val parentFav = (parent?.get("favorite") as? JsonPrimitive)?.intOrNull == 1
                    val keep = parentFav || rec.bool("seen") || rec.bool("bookmark") || rec.num("lastSecondSeen") > 0 ||
                        db.raw(AnimeDb.Table.HISTORY, p.id) != null || p.fields?.any { it in progress } == true
                    if (!keep) continue
                    b.ensure(AnimeDb.Table.ANIME, parentId, parent)
                    b.ensure(AnimeDb.Table.EPISODES, p.id, rec)
                }
                AnimeDb.Table.HISTORY -> {
                    val animeId = rec.str("animeId")
                    b.ensure(AnimeDb.Table.ANIME, animeId, animeId?.let { db.raw(AnimeDb.Table.ANIME, it) })
                    b.ensure(AnimeDb.Table.EPISODES, p.id, db.raw(AnimeDb.Table.EPISODES, p.id))
                }
                AnimeDb.Table.CATEGORIES -> b.ensure(AnimeDb.Table.CATEGORIES, p.id, rec)
            }
            val fields = p.fields
            b.changes += if (fields == null) {
                change(p.t.key, p.id, "put", p.ts, rec, full = true)
            } else {
                change(p.t.key, p.id, "put", p.ts, JsonObject(fields.associateWith { rec[it] ?: kotlinx.serialization.json.JsonNull }))
            }
        }
        return b.changes
    }

    /** First sync with this server (or after its data was reset): send what's kept here, then take everything. */
    private fun joinChanges(): List<JsonObject> {
        val b = Builder()
        val history = db.all(AnimeDb.Table.HISTORY)
        val watchedAnime = history.mapNotNull { it.str("animeId") }.toSet()
        val keepAnime = HashSet<String>()
        for (a in db.all(AnimeDb.Table.ANIME)) {
            val id = a.str("id") ?: continue
            val fav = (a["favorite"] as? JsonPrimitive)?.intOrNull == 1
            if (!fav && id !in watchedAnime) continue
            keepAnime += id
            b.ensure(AnimeDb.Table.ANIME, id, a)
            if (fav) {
                val added = (a["dateAdded"] as? JsonPrimitive)?.longOrNull?.takeIf { it > 0 } ?: ENSURE_TS
                b.changes += change(
                    "anime", id, "put", added,
                    JsonObject(listOf("favorite", "categories", "dateAdded").associateWith { a[it] ?: kotlinx.serialization.json.JsonNull }),
                )
            }
        }
        val watchedAt = history.associate { (it.str("episodeId") ?: "") to ((it["lastWatched"] as? JsonPrimitive)?.longOrNull ?: 0L) }
        for (e in db.all(AnimeDb.Table.EPISODES)) {
            val id = e.str("id") ?: continue
            if (e.str("animeId") !in keepAnime) continue
            b.ensure(AnimeDb.Table.EPISODES, id, e)
            if (e.bool("seen") || e.bool("bookmark") || e.num("lastSecondSeen") > 0) {
                val t = watchedAt[id]?.takeIf { it > 0 } ?: (e["dateFetch"] as? JsonPrimitive)?.longOrNull ?: ENSURE_TS
                b.changes += change(
                    "episodes", id, "put", maxOf(t, 2),
                    JsonObject(listOf("seen", "bookmark", "lastSecondSeen").associateWith { e[it] ?: kotlinx.serialization.json.JsonNull }),
                )
            }
        }
        for (c in db.all(AnimeDb.Table.CATEGORIES)) {
            val id = (c["id"] as? JsonPrimitive)?.contentOrNull ?: continue
            b.ensure(AnimeDb.Table.CATEGORIES, id, c)
        }
        for (h in history) {
            val id = h.str("episodeId") ?: continue
            if (h.str("animeId") !in keepAnime) continue
            b.changes += change("animeHistory", id, "put", (h["lastWatched"] as? JsonPrimitive)?.longOrNull ?: ENSURE_TS, h, full = true)
        }
        return b.changes
    }

    private fun applyRecords(r: JsonObject) {
        val records = (r["records"] as? JsonArray).orEmpty().mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val t = o.str("t") ?: return@mapNotNull null
            val id = (o["id"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            Triple(t, id, o["d"] as? JsonObject)
        }
        db.applyFromServer(records)
    }

    private fun body(server: String?, since: Long, changes: List<JsonElement>) = buildJsonObject {
        if (server != null) put("server", server)
        put("since", since)
        put("changes", JsonArray(changes))
        put("limit", BATCH)
        put("tables", JsonArray(TABLES.map(::JsonPrimitive)))
    }

    /** One full sync: send what changed here, then take what changed elsewhere. */
    suspend fun sync(): Boolean = withContext(Dispatchers.IO) {
        if (!enabled) return@withContext false
        lock.withLock {
            _state.value = State.Syncing
            try {
                var server = db.meta("server")
                if (server == null) {
                    server = status()["server"]?.jsonPrimitive?.contentOrNull ?: throw IllegalStateException("This server has no sync")
                    val first = db.pending()
                    joinChanges().chunked(MAX_CHANGES).forEach { post(body(server, Long.MAX_VALUE, it)) }
                    db.sent(first)
                    db.setMeta("server", server)
                    db.setMeta("cursor", "0")
                }
                var cursor = db.meta("cursor")?.toLongOrNull() ?: 0L
                val pending = db.pending()
                val changes = build(pending)
                val chunks = changes.chunked(MAX_CHANGES).ifEmpty { listOf(emptyList()) }
                for ((i, chunk) in chunks.withIndex()) {
                    val r = post(body(server, if (i == chunks.lastIndex) cursor else Long.MAX_VALUE, chunk))
                    if (i == chunks.lastIndex) {
                        applyRecords(r)
                        cursor = r["cursor"]?.jsonPrimitive?.longOrNull ?: cursor
                        var more = r["more"]?.jsonPrimitive?.booleanOrNull == true
                        while (more) {
                            val next = post(body(server, cursor, emptyList()))
                            applyRecords(next)
                            cursor = next["cursor"]?.jsonPrimitive?.longOrNull ?: cursor
                            more = next["more"]?.jsonPrimitive?.booleanOrNull == true
                        }
                    }
                }
                db.sent(pending)
                db.setMeta("cursor", cursor.toString())
                _state.value = State.Idle
                true
            } catch (e: HttpError) {
                if (e.code == 409) {
                    // the server's data was reset (or the account changed): start over with it
                    db.setMeta("server", null)
                    db.setMeta("cursor", null)
                }
                logcat(LogPriority.WARN, e) { "Anime sync failed" }
                _state.value = State.Failed(e.message ?: "Sync failed")
                false
            } catch (e: Exception) {
                logcat(LogPriority.WARN, e) { "Anime sync failed" }
                _state.value = State.Failed(e.message ?: e::class.java.simpleName)
                false
            }
        }
    }

    /** Forgets the server (when the phone signs in to another account). */
    fun forget() {
        db.setMeta("server", null)
        db.setMeta("cursor", null)
    }

    private var soon: Job? = null

    /** Syncs a few seconds after the last change here. */
    fun syncSoon(delayMs: Long = 3000) {
        if (!enabled) return
        soon?.cancel()
        soon = scope.launch {
            delay(delayMs)
            sync()
        }
    }

    private var watching: Job? = null

    /**
     * While the app is open: syncs after changes here, and within seconds of changes elsewhere (the server's
     * event stream). Safe to call more than once.
     */
    fun start() {
        if (watching?.isActive == true) return
        watching = scope.launch {
            launch { db.changes.drop(1).collect { if (db.pending().isNotEmpty()) syncSoon() } }
            sync()
            var backoff = 5_000L
            while (isActive) {
                if (!enabled) {
                    delay(30_000)
                    continue
                }
                val ok = runCatching { listen() }.isSuccess
                delay(if (ok) 2_000 else backoff)
                backoff = if (ok) 5_000 else minOf(backoff * 2, 120_000)
            }
        }
    }

    private suspend fun listen() = withContext(Dispatchers.IO) {
        val stream = client.newBuilder().readTimeout(70, TimeUnit.SECONDS).build()
        val req = request("/sync/events").header("Accept", "text/event-stream").get().build()
        stream.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw HttpError(r.code, "HTTP ${r.code}")
            val source = r.body.source()
            var first = true
            while (isActive) {
                val line = source.readUtf8Line() ?: break
                if (!line.startsWith("data:")) continue
                val o = runCatching { animeJson.parseToJsonElement(line.removePrefix("data:").trim()).jsonObject }.getOrNull() ?: continue
                val origin = o["origin"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (first) {
                    first = false
                    continue
                }
                if (origin != clientId) syncSoon(500)
            }
        }
    }

    private fun JsonArray?.orEmpty(): List<JsonElement> = this ?: emptyList()
}
