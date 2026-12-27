package eu.kanade.tachiyomi.data.anime

import android.app.Application
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.floor

/**
 * Tachiyomi Web: what the person does with anime (as the website's src/lib/anime.ts does it), so both keep
 * their libraries the same way.
 */
object AnimeLibrary {

    val db: AnimeDb by lazy { AnimeDb.get(Injekt.get<Application>()) }

    /** What extensions keep with an entry between calls (SAnime.memo): only for this run of the app. */
    private val memos = ConcurrentHashMap<String, JsonObject>()

    private fun obj(vararg pairs: Pair<String, Any?>): JsonObject = JsonObject(pairs.associate { (k, v) -> k to json(v) })

    private fun json(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is JsonElement -> v
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is List<*> -> JsonArray(v.map(::json))
        else -> JsonPrimitive(v.toString())
    }

    private fun fetchType(s: SAnime): String? =
        runCatching { if (s.fetch_type == FetchType.Seasons) "seasons" else "episodes" }.getOrNull()

    fun genres(s: SAnime): List<String> =
        runCatching { s.genre }.getOrNull().orEmpty().split(",").map { it.trim() }.filter { it.isNotEmpty() }.distinct()

    private fun remember(sourceId: Long, url: String, s: SAnime) {
        runCatching { s.memo }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { memos["$sourceId|$url"] = it }
    }

    /** The extension's view of a stored entry. */
    fun toSAnime(a: AnimeRec): SAnime = SAnime.create().apply {
        url = a.url
        title = a.title
        thumbnail_url = a.coverUrl
        background_url = a.backgroundUrl
        author = a.author
        artist = a.artist
        description = a.description
        genre = a.genres.joinToString(", ")
        status = a.status
        initialized = a.initialized
        if (a.fetchType == "seasons") fetch_type = FetchType.Seasons
        memos["${a.source}|${a.url}"]?.let { memo = it }
    }

    fun toSEpisode(e: EpisodeRec): SEpisode = SEpisode.create().apply {
        url = e.url
        name = e.name
        episode_number = e.episodeNumber.toFloat()
        scanlator = e.scanlator
        date_upload = e.dateUpload
        e.fillermark?.let { fillermark = it }
        summary = e.summary
        preview_url = e.previewUrl
        memos["e|${e.id}"]?.let { memo = it }
    }

    /** Keeps an entry seen in a source's list (the details screen opens it from here). */
    fun upsert(sourceId: Long, s: SAnime): AnimeRec {
        val id = AnimeIds.anime(sourceId, s.url)
        remember(sourceId, s.url, s)
        val cover = AnimeIds.wrapCover(sourceId, runCatching { s.thumbnail_url }.getOrNull())
        db.anime(id)?.let { old ->
            if (old.favorite == 0 && (old.title != s.title || (cover != null && old.thumbnailUrl != cover))) {
                db.put(AnimeDb.Table.ANIME, id, obj("title" to s.title, "thumbnailUrl" to (cover ?: old.thumbnailUrl)), send = false)
                return db.anime(id)!!
            }
            return old
        }
        val a = AnimeRec(
            id = id,
            sourceId = sourceId.toString(),
            url = s.url,
            title = s.title,
            author = runCatching { s.author }.getOrNull(),
            artist = runCatching { s.artist }.getOrNull(),
            description = runCatching { s.description }.getOrNull(),
            genres = genres(s),
            status = runCatching { s.status }.getOrDefault(0),
            thumbnailUrl = cover,
            backgroundUrl = runCatching { s.background_url }.getOrNull(),
            fetchType = fetchType(s),
        )
        // a new entry stays on this phone until it is in the library or watched (AnimeSync sends only those)
        db.putRec(AnimeDb.Table.ANIME, id, a, AnimeRec.serializer(), send = true)
        return a
    }

    /** Stores a source's episode list. Returns the new episodes (none the first time). */
    fun syncEpisodes(anime: AnimeRec, list: List<SEpisode>): List<EpisodeRec> {
        val now = System.currentTimeMillis()
        val existing = db.episodes(anime.id).associateBy { it.id }
        // more likely a broken source than a show without episodes
        if (list.isEmpty() && existing.isNotEmpty()) error("The source sent no episodes: yours are kept")
        val seen = HashSet<String>()
        val added = ArrayList<EpisodeRec>()
        // a show's first episode list isn't "new episodes" in Updates: it counts from when it joined the library
        val first = if (existing.isEmpty() && anime.dateAdded > 0) minOf(anime.dateAdded, now) else now
        db.batch {
            list.forEachIndexed { i, s ->
                val id = AnimeIds.episode(anime.id, s.url)
                if (!seen.add(id)) return@forEachIndexed
                runCatching { s.memo }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { memos["e|$id"] = it }
                val old = existing[id]
                val ep = EpisodeRec(
                    id = id,
                    animeId = anime.id,
                    url = s.url,
                    name = s.name,
                    scanlator = s.scanlator,
                    episodeNumber = s.episode_number.toDouble(),
                    dateUpload = s.date_upload.takeIf { it > 0 } ?: old?.dateUpload ?: 0,
                    dateFetch = old?.dateFetch ?: first,
                    sourceOrder = i,
                    seen = old?.seen ?: false,
                    bookmark = old?.bookmark ?: false,
                    lastSecondSeen = old?.lastSecondSeen ?: 0.0,
                    totalSeconds = old?.totalSeconds ?: 0.0,
                    fillermark = runCatching { s.fillermark }.getOrNull(),
                    summary = runCatching { s.summary }.getOrNull(),
                    previewUrl = runCatching { s.preview_url }.getOrNull(),
                )
                if (old == null) added += ep
                val changed = old == null || old.name != ep.name || old.sourceOrder != ep.sourceOrder ||
                    old.episodeNumber != ep.episodeNumber || old.scanlator != ep.scanlator ||
                    old.dateUpload != ep.dateUpload || old.summary != ep.summary || old.previewUrl != ep.previewUrl ||
                    (old.fillermark == true) != (ep.fillermark == true)
                if (changed) db.putRec(AnimeDb.Table.EPISODES, id, ep, EpisodeRec.serializer(), send = true)
            }
            // episodes the source dropped go, unless they hold progress
            existing.values
                .filter { it.id !in seen && !it.seen && !it.bookmark && it.lastSecondSeen <= 0 }
                .forEach { db.delete(AnimeDb.Table.EPISODES, it.id) }
            val patch = buildMap<String, Any?> {
                put("lastFetched", now)
                if (added.isNotEmpty() && existing.isNotEmpty()) put("lastUpdate", now)
            }
            db.put(AnimeDb.Table.ANIME, anime.id, obj(*patch.toList().toTypedArray()))
        }
        return if (existing.isNotEmpty()) added else emptyList()
    }

    class Refreshed(val anime: AnimeRec, val seasons: List<SAnime>, val webUrl: String?)

    /** Fetches details and episodes from the source; gives the seasons when the entry is a group of them. */
    suspend fun refresh(anime: AnimeRec, details: Boolean = true, episodes: Boolean = true): Refreshed =
        withContext(Dispatchers.IO) {
            val source = AnimeSources.get(anime.source) ?: throw IllegalStateException("This anime's extension isn't installed")
            val s = toSAnime(anime)
            val withDetails = if (details) source.getAnimeEpisodeUpdate(s, emptyList(), true, false).anime else s
            if (runCatching { withDetails.url }.getOrNull().isNullOrEmpty()) withDetails.url = anime.url
            if (runCatching { withDetails.title }.getOrNull().isNullOrEmpty()) withDetails.title = anime.title
            remember(anime.source, anime.url, withDetails)
            val type = fetchType(withDetails) ?: anime.fetchType
            if (details) {
                db.put(
                    AnimeDb.Table.ANIME,
                    anime.id,
                    obj(
                        "title" to withDetails.title.ifBlank { anime.title },
                        "author" to runCatching { withDetails.author }.getOrNull(),
                        "artist" to runCatching { withDetails.artist }.getOrNull(),
                        "description" to runCatching { withDetails.description }.getOrNull(),
                        "genres" to genres(withDetails),
                        "status" to runCatching { withDetails.status }.getOrDefault(0),
                        "thumbnailUrl" to (AnimeIds.wrapCover(anime.source, runCatching { withDetails.thumbnail_url }.getOrNull()) ?: anime.thumbnailUrl),
                        "backgroundUrl" to runCatching { withDetails.background_url }.getOrNull(),
                        "fetchType" to type,
                        "initialized" to true,
                    ),
                )
            }
            var seasons = emptyList<SAnime>()
            if (type == "seasons") {
                if (episodes) seasons = source.getAnimeSeasonUpdate(withDetails, emptyList(), false, true).seasons
            } else if (episodes) {
                val list = source.getAnimeEpisodeUpdate(withDetails, emptyList(), false, true).episodes
                syncEpisodes(db.anime(anime.id) ?: anime, list)
            }
            val web = (source as? AnimeHttpSource)?.let { runCatching { it.getAnimeUrl(withDetails) }.getOrNull() }
            Refreshed(db.anime(anime.id) ?: anime, seasons, web)
        }

    class UpdateResult(
        val found: Int,
        val failed: List<String>,
        val total: Int,
        /** each show that got new episodes, with them */
        val fresh: List<Pair<AnimeRec, List<EpisodeRec>>> = emptyList(),
    )

    /** Checks every anime in the library for new episodes, a few at a time. */
    suspend fun updateLibrary(onProgress: (Int, Int) -> Unit = { _, _ -> }): UpdateResult = coroutineScope {
        val list = db.library().filter { it.fetchType != "seasons" && AnimeSources.get(it.source) != null }
        val gate = Semaphore(3)
        var done = 0
        val failed = java.util.Collections.synchronizedList(ArrayList<String>())
        val fresh = java.util.Collections.synchronizedList(ArrayList<Pair<AnimeRec, List<EpisodeRec>>>())
        val found = list.map { a ->
            async(Dispatchers.IO) {
                gate.withPermit {
                    val n = runCatching {
                        val source: AnimeCatalogueSource = AnimeSources.get(a.source)!!
                        val eps = source.getAnimeEpisodeUpdate(toSAnime(a), emptyList(), false, true).episodes
                        val added = syncEpisodes(a, eps)
                        if (added.isNotEmpty()) fresh += a to added
                        added.size
                    }.getOrElse {
                        failed += a.title
                        0
                    }
                    synchronized(this@AnimeLibrary) { onProgress(++done, list.size) }
                    n
                }
            }
        }.awaitAll().sum()
        UpdateResult(found, failed.toList(), list.size, fresh.toList())
    }

    suspend fun setFavorite(anime: AnimeRec, favorite: Boolean) {
        if (favorite) {
            db.put(AnimeDb.Table.ANIME, anime.id, obj("favorite" to 1, "dateAdded" to System.currentTimeMillis()))
            if (!anime.initialized || db.episodes(anime.id).isEmpty()) runCatching { refresh(db.anime(anime.id) ?: anime) }
        } else {
            db.put(AnimeDb.Table.ANIME, anime.id, obj("favorite" to 0, "categories" to emptyList<Long>(), "leftCategories" to (db.anime(anime.id) ?: anime).categories))
        }
    }

    /**
     * Moves a show to another source (as Tachiyomi's migrate): the new entry takes its place in the library with
     * its categories, and watched episodes (matched by number) keep their progress. The old one leaves the library.
     */
    suspend fun migrate(old: AnimeRec, sourceId: Long, s: SAnime): AnimeRec {
        val target = withContext(Dispatchers.IO) { upsert(sourceId, s) }
        if (target.id == old.id) return target
        refresh(target)
        val oldEps = db.episodes(old.id)
        val byNumber = db.episodes(target.id).filter { it.episodeNumber >= 0 }.associateBy { it.episodeNumber }
        val oldHistory = db.historyOf(old.id).associateBy { it.episodeId }
        db.batch {
            for (e in oldEps) {
                if (!e.seen && !e.bookmark && e.lastSecondSeen <= 0) continue
                val n = byNumber[e.episodeNumber] ?: continue
                val seen = n.seen || e.seen
                db.put(
                    AnimeDb.Table.EPISODES,
                    n.id,
                    obj(
                        "seen" to seen,
                        "bookmark" to (n.bookmark || e.bookmark),
                        "lastSecondSeen" to if (seen) 0 else maxOf(n.lastSecondSeen, e.lastSecondSeen).toLong(),
                    ),
                )
                oldHistory[e.id]?.let { h ->
                    val moved = AnimeHistoryRec(n.id, target.id, h.lastWatched)
                    db.put(AnimeDb.Table.HISTORY, n.id, animeJson.encodeToJsonElement(moved).jsonObject)
                }
            }
            db.put(
                AnimeDb.Table.ANIME,
                target.id,
                obj(
                    "favorite" to 1,
                    "dateAdded" to (old.dateAdded.takeIf { it > 0 } ?: System.currentTimeMillis()),
                    "categories" to old.categories,
                    "episodeOrder" to old.episodeOrder,
                ),
            )
            // its place in Up next (server/upnext.mjs)
            db.raw(AnimeDb.Table.ANIME, old.id)?.get("queued")?.let { db.put(AnimeDb.Table.ANIME, target.id, obj("queued" to it)) }
            db.put(AnimeDb.Table.ANIME, old.id, obj("favorite" to 0, "categories" to emptyList<Long>(), "leftCategories" to old.categories))
        }
        return db.anime(target.id) ?: target
    }

    // ---------- categories (synced with the website's anime categories) ----------

    fun setCategories(animeId: String, ids: List<Long>) {
        db.put(AnimeDb.Table.ANIME, animeId, obj("categories" to ids))
    }

    fun addCategory(name: String) {
        // big random ids, as the website makes them, so two devices never pick the same
        val id = (1L shl 31) + (Math.random() * ((1L shl 52) - (1L shl 31))).toLong()
        val order = (db.categories().maxOfOrNull { it.order } ?: 0) + 1
        db.put(AnimeDb.Table.CATEGORIES, id.toString(), obj("id" to id, "name" to name.trim(), "order" to order))
    }

    fun renameCategory(id: Long, name: String) {
        db.put(AnimeDb.Table.CATEGORIES, id.toString(), obj("name" to name.trim()))
    }

    fun tagCategory(id: Long, nsfw: Boolean) {
        db.put(AnimeDb.Table.CATEGORIES, id.toString(), obj("nsfw" to nsfw))
    }

    /** What the screens show: without what the NSFW filter hides. */
    fun shownLibrary(nsfw: Boolean = TwNsfw.on.value) = db.library().filter(TwNsfw.anime(nsfw))

    fun shownHistory(nsfw: Boolean = TwNsfw.on.value): List<AnimeHistoryRec> {
        val shown = TwNsfw.anime(nsfw)
        val of = HashMap<String, Boolean>()
        return db.history().filter { h -> of.getOrPut(h.animeId) { db.anime(h.animeId)?.let(shown) ?: !nsfw } }
    }

    fun moveCategory(id: Long, by: Int) {
        val list = db.categories().toMutableList()
        val i = list.indexOfFirst { it.id == id }
        val j = i + by
        if (i < 0 || j !in list.indices) return
        list.add(j, list.removeAt(i))
        db.batch { list.forEachIndexed { k, c -> if (c.order != k + 1) db.put(AnimeDb.Table.CATEGORIES, c.id.toString(), obj("order" to k + 1)) } }
    }

    fun deleteCategory(id: Long) {
        db.batch {
            db.delete(AnimeDb.Table.CATEGORIES, id.toString())
            for (a in db.library()) if (id in a.categories) setCategories(a.id, a.categories - id)
        }
    }

    fun markEpisodes(ids: Collection<String>, seen: Boolean? = null, bookmark: Boolean? = null) {
        db.batch {
            for (id in ids) {
                val patch = buildList<Pair<String, Any?>> {
                    seen?.let { add("seen" to it) }
                    bookmark?.let { add("bookmark" to it) }
                    if (seen == false) add("lastSecondSeen" to 0)
                }
                db.put(AnimeDb.Table.EPISODES, id, obj(*patch.toTypedArray()))
            }
        }
    }

    /** Called while watching: remembers the position, and marks the episode seen near its end. */
    fun saveProgress(ep: EpisodeRec, seconds: Double, total: Double): Boolean {
        val finished = total > 0 && seconds / total >= 0.85
        db.batch {
            val patch = buildList<Pair<String, Any?>> {
                add("lastSecondSeen" to if (finished) 0 else floor(seconds).toLong())
                add("totalSeconds" to floor(total).toLong())
                if (finished && !(db.episode(ep.id)?.seen ?: ep.seen)) add("seen" to true)
            }
            db.put(AnimeDb.Table.EPISODES, ep.id, obj(*patch.toTypedArray()))
            val h = AnimeHistoryRec(ep.id, ep.animeId, System.currentTimeMillis())
            db.put(AnimeDb.Table.HISTORY, ep.id, animeJson.encodeToJsonElement(h).jsonObject)
        }
        // AniList / MyAnimeList, when the show is linked there
        if (finished) AnimeTracking.onWatched(ep)
        return finished
    }

    fun removeHistory(animeId: String) {
        db.batch { db.historyOf(animeId).forEach { db.delete(AnimeDb.Table.HISTORY, it.episodeId) } }
    }

    fun sortEpisodes(list: List<EpisodeRec>, order: String?): List<EpisodeRec> {
        val s = list.sortedBy { it.sourceOrder }
        return if (order == "asc") s.reversed() else s
    }

    /** Oldest unseen episode (the one to watch next). */
    fun nextEpisode(list: List<EpisodeRec>): EpisodeRec? = list.sortedByDescending { it.sourceOrder }.firstOrNull { !it.seen }

    /** Shows to go on with, the latest first: the episode you stopped in, or the next one not watched, and when it was. */
    fun resume(history: List<AnimeHistoryRec>, limit: Int): List<Triple<AnimeRec, EpisodeRec, Long>> {
        val shows = HashSet<String>()
        return history.asSequence().filter { shows.add(it.animeId) }.mapNotNull { h ->
            val a = db.anime(h.animeId) ?: return@mapNotNull null
            val eps = db.episodes(a.id)
            val last = eps.find { it.id == h.episodeId }
            val e = if (last != null && !last.seen) last else eps.filter { !it.seen && (last == null || it.sourceOrder < last.sourceOrder) }.maxByOrNull { it.sourceOrder }
            e?.let { Triple(a, it, h.lastWatched) }
        }.take(limit).toList()
    }

    fun label(e: EpisodeRec) = e.name.ifBlank { if (e.episodeNumber >= 0) "Episode ${fmtNumber(e.episodeNumber)}" else "Episode" }

    private fun fmtNumber(d: Double) = if (d == floor(d)) d.toLong().toString() else d.toString()

    fun formatSeconds(sec: Double): String {
        val s = maxOf(0L, sec.toLong())
        val h = s / 3600
        val m = (s % 3600) / 60
        val r = s % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, r) else "%d:%02d".format(m, r)
    }
}
