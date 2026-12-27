package eu.kanade.tachiyomi.data.anime

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * Tachiyomi Web: the app's anime library (anime.db), kept apart from TachiyomiSY's own database.
 *
 * Every record is kept whole as the website's JSON (so fields the app doesn't know survive a round trip),
 * with a few columns beside it for lookups. What the person changes goes in the outbox until it reaches
 * the server ([AnimeSync]).
 */
class AnimeDb(context: Context) : SQLiteOpenHelper(context, "anime.db", null, 1) {

    enum class Table(val key: String) {
        ANIME("anime"),
        EPISODES("episodes"),
        HISTORY("animeHistory"),
        CATEGORIES("animeCategories"),
        ;

        companion object {
            fun of(key: String) = entries.find { it.key == key }
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE rec(t TEXT NOT NULL, id TEXT NOT NULL, d TEXT NOT NULL, parent TEXT, " +
                "fav INTEGER NOT NULL DEFAULT 0, ord INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(t, id))",
        )
        db.execSQL("CREATE INDEX rec_parent ON rec(t, parent)")
        db.execSQL("CREATE INDEX rec_fav ON rec(t, fav)")
        db.execSQL(
            "CREATE TABLE outbox(t TEXT NOT NULL, id TEXT NOT NULL, op TEXT NOT NULL, fields TEXT NOT NULL, " +
                "ts INTEGER NOT NULL, PRIMARY KEY(t, id))",
        )
        db.execSQL("CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    private val _changes = MutableStateFlow(0L)

    /** Goes up with every write: screens read again when it changes. */
    val changes: StateFlow<Long> = _changes.asStateFlow()

    private fun changed() {
        _changes.value++
    }

    // ---------- reading ----------

    fun raw(t: Table, id: String): JsonObject? =
        readableDatabase.rawQuery("SELECT d FROM rec WHERE t = ? AND id = ?", arrayOf(t.key, id)).use {
            if (it.moveToFirst()) parse(it.getString(0)) else null
        }

    private fun list(sql: String, args: Array<String>): List<JsonObject> =
        readableDatabase.rawQuery(sql, args).use { c ->
            buildList { while (c.moveToNext()) parse(c.getString(0))?.let(::add) }
        }

    private fun parse(s: String) = runCatching { animeJson.parseToJsonElement(s).jsonObject }.getOrNull()

    private inline fun <reified T> JsonObject.decode(): T? = runCatching { animeJson.decodeFromJsonElement<T>(this) }.getOrNull()

    fun anime(id: String): AnimeRec? = raw(Table.ANIME, id)?.decode()
    fun episode(id: String): EpisodeRec? = raw(Table.EPISODES, id)?.decode()

    fun library(): List<AnimeRec> =
        list("SELECT d FROM rec WHERE t = 'anime' AND fav = 1", emptyArray()).mapNotNull { it.decode<AnimeRec>() }

    fun episodes(animeId: String): List<EpisodeRec> =
        list("SELECT d FROM rec WHERE t = 'episodes' AND parent = ?", arrayOf(animeId))
            .mapNotNull { it.decode<EpisodeRec>() }

    fun history(): List<AnimeHistoryRec> =
        list("SELECT d FROM rec WHERE t = 'animeHistory' ORDER BY ord DESC", emptyArray())
            .mapNotNull { it.decode<AnimeHistoryRec>() }

    fun historyOf(animeId: String): List<AnimeHistoryRec> =
        list("SELECT d FROM rec WHERE t = 'animeHistory' AND parent = ?", arrayOf(animeId))
            .mapNotNull { it.decode<AnimeHistoryRec>() }

    fun hasHistory(animeId: String): Boolean =
        readableDatabase.rawQuery(
            "SELECT 1 FROM rec WHERE t = 'animeHistory' AND parent = ? LIMIT 1",
            arrayOf(animeId),
        ).use { it.moveToFirst() }

    fun categories(): List<AnimeCategoryRec> =
        list("SELECT d FROM rec WHERE t = 'animeCategories' ORDER BY ord", emptyArray()).mapNotNull { it.decode<AnimeCategoryRec>() }

    fun all(t: Table): List<JsonObject> = list("SELECT d FROM rec WHERE t = ?", arrayOf(t.key))

    // ---------- writing ----------

    private fun columns(t: Table, d: JsonObject): ContentValues = ContentValues().apply {
        fun str(k: String) = (d[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
        when (t) {
            Table.ANIME -> put("fav", (d["favorite"] as? JsonPrimitive)?.intOrNull ?: 0)
            Table.EPISODES -> put("parent", str("animeId"))
            Table.HISTORY -> {
                put("parent", str("animeId"))
                put("ord", (d["lastWatched"] as? JsonPrimitive)?.longOrNull ?: 0L)
            }
            Table.CATEGORIES -> put("ord", (d["order"] as? JsonPrimitive)?.longOrNull ?: 0L)
        }
    }

    private fun write(db: SQLiteDatabase, t: Table, id: String, d: JsonObject) {
        val v = columns(t, d)
        v.put("t", t.key)
        v.put("id", id)
        v.put("d", d.toString())
        db.insertWithOnConflict("rec", null, v, SQLiteDatabase.CONFLICT_REPLACE)
    }

    /**
     * Writes fields of a record (making it if it's new: then [fields] is the whole record).
     * [send]: the change goes to the server, as the fields named (or the whole record when it's new).
     */
    fun put(t: Table, id: String, fields: JsonObject, send: Boolean = true, ts: Long = System.currentTimeMillis()) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val old = raw(t, id)
            val merged = JsonObject((old ?: emptyMap()) + fields)
            write(db, t, id, merged)
            if (send) queue(db, t, id, "put", if (old == null) null else fields.keys, ts)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        changed()
    }

    fun <T> putRec(t: Table, id: String, rec: T, serializer: kotlinx.serialization.KSerializer<T>, send: Boolean) {
        put(t, id, animeJson.encodeToJsonElement(serializer, rec).jsonObject, send)
    }

    fun delete(t: Table, id: String, send: Boolean = true) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("rec", "t = ? AND id = ?", arrayOf(t.key, id))
            if (send) queue(db, t, id, "del", null, System.currentTimeMillis())
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        changed()
    }

    /** Many writes at once, as one change for the screens. */
    fun batch(block: () -> Unit) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            block()
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        changed()
    }

    // ---------- the outbox ----------

    /** A change waiting to go to the server: [fields] null means the whole record. */
    data class Pending(val t: Table, val id: String, val op: String, val fields: Set<String>?, val ts: Long)

    private fun queue(db: SQLiteDatabase, t: Table, id: String, op: String, fields: Set<String>?, ts: Long) {
        val old = db.rawQuery("SELECT op, fields FROM outbox WHERE t = ? AND id = ?", arrayOf(t.key, id)).use {
            if (it.moveToFirst()) it.getString(0) to it.getString(1) else null
        }
        val f: Set<String>? = when {
            op == "del" -> null
            old == null -> fields
            old.first == "del" || old.second == ALL || fields == null -> null
            else -> decodeFields(old.second).orEmpty() + fields
        }
        val v = ContentValues().apply {
            put("t", t.key)
            put("id", id)
            put("op", op)
            put("fields", if (f == null) ALL else JsonArray(f.map(::JsonPrimitive)).toString())
            put("ts", ts)
        }
        db.insertWithOnConflict("outbox", null, v, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun decodeFields(s: String): Set<String>? =
        if (s == ALL) null else runCatching {
            (animeJson.parseToJsonElement(s) as JsonArray).map { it.jsonPrimitive.content }.toSet()
        }.getOrNull()

    fun pending(): List<Pending> =
        readableDatabase.rawQuery("SELECT t, id, op, fields, ts FROM outbox", null).use { c ->
            buildList {
                while (c.moveToNext()) {
                    val t = Table.of(c.getString(0)) ?: continue
                    add(Pending(t, c.getString(1), c.getString(2), decodeFields(c.getString(3)), c.getLong(4)))
                }
            }
        }

    /** Takes sent changes out of the outbox, unless they changed again while being sent. */
    fun sent(list: List<Pending>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (p in list) db.delete("outbox", "t = ? AND id = ? AND ts = ?", arrayOf(p.t.key, p.id, p.ts.toString()))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun pendingFor(t: Table, id: String): Pending? = pending().find { it.t == t && it.id == id }

    /**
     * Writes records from the server, keeping changes here that haven't been sent yet.
     */
    fun applyFromServer(records: List<Triple<String, String, JsonObject?>>) {
        if (records.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            // inside the transaction: a change made between reading this and writing would be lost
            val waiting = pending().associateBy { it.t.key + "\u0000" + it.id }
            for ((tk, id, d) in records) {
                val t = Table.of(tk) ?: continue
                val p = waiting[tk + "\u0000" + id]
                if (d == null) {
                    if (p == null) db.delete("rec", "t = ? AND id = ?", arrayOf(t.key, id))
                    continue
                }
                if (p != null && (p.op == "del" || p.fields == null)) continue // ours goes up next
                var rec = d
                if (p != null) {
                    val local = raw(t, id)
                    if (local != null) rec = JsonObject(rec + p.fields!!.mapNotNull { f -> local[f]?.let { f to it } })
                }
                write(db, t, id, rec)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        changed()
    }

    // ---------- settings ----------

    fun meta(k: String): String? =
        readableDatabase.rawQuery("SELECT v FROM meta WHERE k = ?", arrayOf(k)).use { if (it.moveToFirst()) it.getString(0) else null }

    fun setMeta(k: String, v: String?) {
        if (v == null) {
            writableDatabase.delete("meta", "k = ?", arrayOf(k))
        } else {
            writableDatabase.insertWithOnConflict(
                "meta",
                null,
                ContentValues().apply {
                    put("k", k)
                    put("v", v)
                },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
        }
    }

    companion object {
        private const val ALL = "all"

        @Volatile private var instance: AnimeDb? = null

        fun get(context: Context): AnimeDb =
            instance ?: synchronized(this) { instance ?: AnimeDb(context.applicationContext).also { instance = it } }

        @Suppress("unused")
        private fun JsonElement.bool() = (this as? JsonPrimitive)?.booleanOrNull
    }
}
