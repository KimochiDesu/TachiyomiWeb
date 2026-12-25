package tachiyomiweb.runner

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import android.content.res.Resources
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** The Android "application" extensions see: storage paths and SharedPreferences backed by JSON files. */
class RunnerApp(
    private val dataDir: File,
) : Application() {
    private val prefs = ConcurrentHashMap<String, JsonSharedPreferences>()
    private val prefsDir = File(dataDir, "prefs").apply { mkdirs() }

    override fun getSharedPreferences(
        name: String,
        mode: Int,
    ): SharedPreferences = prefs.getOrPut(name) { JsonSharedPreferences(File(prefsDir, safeName(name) + ".json")) }

    override fun getSharedPreferencesPath(name: String): File = File(prefsDir, safeName(name) + ".json")

    override fun getFilesDir(): File = File(dataDir, "files").apply { mkdirs() }

    override fun getCacheDir(): File = File(dataDir, "cache").apply { mkdirs() }

    override fun getNoBackupFilesDir(): File = filesDir

    override fun getDataDir(): File = dataDir

    override fun getDir(
        name: String,
        mode: Int,
    ): File = File(dataDir, "app_" + safeName(name)).apply { mkdirs() }

    override fun getExternalFilesDir(type: String?): File = filesDir

    override fun getApplicationContext(): Context = this

    override fun getPackageName(): String = "app.tachiyomiweb"

    // extensions only ask for this to draw a window (a captcha); without it they'd fail with a bare NullPointerException
    override fun getResources(): Resources =
        throw IllegalStateException(
            "The site wants a check done by a person, usually a captcha, and the server has no screen to show it on. Try again later, or open this series in the Android app.",
        )

    companion object {
        fun safeName(name: String) = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
    }
}

/** SharedPreferences persisted as a small JSON file, written on apply()/commit(). */
class JsonSharedPreferences(
    private val file: File,
) : SharedPreferences {
    private val values = ConcurrentHashMap<String, Any>()
    private val listeners = mutableSetOf<SharedPreferences.OnSharedPreferenceChangeListener>()

    init {
        if (file.exists()) {
            runCatching {
                val obj = Json.parseToJsonElement(file.readText()) as JsonObject
                for ((k, v) in obj) fromJson(v)?.let { values[k] = it }
            }
        }
    }

    private fun fromJson(v: JsonElement): Any? =
        when (v) {
            is JsonArray -> v.map { it.jsonPrimitive.content }.toMutableSet()
            is JsonObject -> {
                // typed numbers: {"t":"i","v":1}
                val t = (v["t"] as? JsonPrimitive)?.content
                val p = v["v"] as? JsonPrimitive
                when (t) {
                    "i" -> p?.longOrNull?.toInt()
                    "l" -> p?.longOrNull
                    "f" -> p?.doubleOrNull?.toFloat()
                    else -> null
                }
            }
            is JsonPrimitive ->
                when {
                    v.isString -> v.content
                    v.booleanOrNull != null -> v.booleanOrNull
                    else -> v.content
                }
        }

    private fun toJson(v: Any): JsonElement =
        when (v) {
            is String -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            is Int -> JsonObject(mapOf("t" to JsonPrimitive("i"), "v" to JsonPrimitive(v)))
            is Long -> JsonObject(mapOf("t" to JsonPrimitive("l"), "v" to JsonPrimitive(v)))
            is Float -> JsonObject(mapOf("t" to JsonPrimitive("f"), "v" to JsonPrimitive(v)))
            is Set<*> -> JsonArray(v.map { JsonPrimitive(it.toString()) })
            else -> JsonPrimitive(v.toString())
        }

    @Synchronized
    private fun save() {
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".tmp")
        tmp.writeText(JsonObject(values.mapValues { toJson(it.value) }).toString())
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
    }

    override fun getAll(): MutableMap<String, *> = HashMap(values)

    override fun getString(
        key: String,
        defValue: String?,
    ): String? = values[key] as? String ?: defValue

    @Suppress("UNCHECKED_CAST")
    override fun getStringSet(
        key: String,
        defValues: MutableSet<String>?,
    ): MutableSet<String>? = (values[key] as? Set<String>)?.toMutableSet() ?: defValues

    override fun getInt(
        key: String,
        defValue: Int,
    ): Int = (values[key] as? Number)?.toInt() ?: (values[key] as? String)?.toIntOrNull() ?: defValue

    override fun getLong(
        key: String,
        defValue: Long,
    ): Long = (values[key] as? Number)?.toLong() ?: (values[key] as? String)?.toLongOrNull() ?: defValue

    override fun getFloat(
        key: String,
        defValue: Float,
    ): Float = (values[key] as? Number)?.toFloat() ?: (values[key] as? String)?.toFloatOrNull() ?: defValue

    override fun getBoolean(
        key: String,
        defValue: Boolean,
    ): Boolean = values[key] as? Boolean ?: defValue

    override fun contains(key: String): Boolean = values.containsKey(key)

    override fun edit(): SharedPreferences.Editor = Editor()

    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        synchronized(listeners) { listeners += listener }
    }

    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        synchronized(listeners) { listeners -= listener }
    }

    private inner class Editor : SharedPreferences.Editor {
        private val changes = LinkedHashMap<String, Any?>()
        private var clear = false

        override fun putString(
            key: String,
            value: String?,
        ) = apply { changes[key] = value }

        override fun putStringSet(
            key: String,
            values: MutableSet<String>?,
        ) = apply { changes[key] = values?.toMutableSet() }

        override fun putInt(
            key: String,
            value: Int,
        ) = apply { changes[key] = value }

        override fun putLong(
            key: String,
            value: Long,
        ) = apply { changes[key] = value }

        override fun putFloat(
            key: String,
            value: Float,
        ) = apply { changes[key] = value }

        override fun putBoolean(
            key: String,
            value: Boolean,
        ) = apply { changes[key] = value }

        override fun remove(key: String) = apply { changes[key] = null }

        override fun clear() = apply { clear = true }

        override fun commit(): Boolean {
            if (clear) values.clear()
            for ((k, v) in changes) if (v == null) values.remove(k) else values[k] = v
            save()
            val ls = synchronized(listeners) { listeners.toList() }
            for (k in changes.keys) ls.forEach { runCatching { it.onSharedPreferenceChanged(this@JsonSharedPreferences, k) } }
            return true
        }

        override fun apply() {
            commit()
        }
    }
}
