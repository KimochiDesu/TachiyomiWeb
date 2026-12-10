package tachiyomiweb.runner

import androidx.preference.CheckBoxPreference
import androidx.preference.EditTextPreference
import androidx.preference.ListPreference
import androidx.preference.MultiSelectListPreference
import androidx.preference.Preference
import androidx.preference.SwitchPreferenceCompat
import eu.kanade.tachiyomi.source.model.Filter
import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

@Serializable
data class MangaDto(
    val url: String,
    val title: String,
    val artist: String? = null,
    val author: String? = null,
    val description: String? = null,
    val genre: List<String> = emptyList(),
    val status: Int = 0,
    val thumbnailUrl: String? = null,
    val initialized: Boolean = false,
    val memo: JsonObject? = null,
)

@Serializable
data class ChapterDto(
    val url: String,
    val name: String,
    val dateUpload: Long = 0,
    val chapterNumber: Float = -1f,
    val scanlator: String? = null,
    val memo: JsonObject? = null,
)

@Serializable
data class PageDto(
    val index: Int,
    val url: String = "",
    val imageUrl: String? = null,
)

@Serializable
data class MangasPageDto(
    val mangas: List<MangaDto>,
    val hasNextPage: Boolean,
)

fun SManga.toDto() =
    MangaDto(
        url = url,
        title = runCatching { title }.getOrDefault(""),
        artist = artist,
        author = author,
        description = description,
        genre = genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty(),
        status = status,
        thumbnailUrl = thumbnail_url,
        initialized = initialized,
        memo = runCatching { memo }.getOrNull()?.takeIf { it.isNotEmpty() },
    )

fun MangaDto.toSManga(): SManga =
    SManga.create().also {
        it.url = url
        it.title = title
        it.artist = artist
        it.author = author
        it.description = description
        it.genre = genre.joinToString(", ").ifEmpty { null }
        it.status = status
        it.thumbnail_url = thumbnailUrl
        it.initialized = initialized
        memo?.let { m -> it.memo = m }
    }

fun SChapter.toDto() =
    ChapterDto(
        url = url,
        name = name,
        dateUpload = date_upload,
        chapterNumber = chapter_number,
        scanlator = scanlator,
        memo = runCatching { memo }.getOrNull()?.takeIf { it.isNotEmpty() },
    )

fun ChapterDto.toSChapter(): SChapter =
    SChapter.create().also {
        it.url = url
        it.name = name
        it.date_upload = dateUpload
        it.chapter_number = chapterNumber
        it.scanlator = scanlator
        memo?.let { m -> it.memo = m }
    }

fun Page.toDto() = PageDto(index, url, imageUrl)

fun PageDto.toPage() = Page(index, url, imageUrl)

// ---------- filters ----------

fun FilterList.toJson(): JsonArray = JsonArray(map { it.toJson() })

private fun str(s: String?) = if (s == null) JsonNull else JsonPrimitive(s)

fun Filter<*>.toJson(): JsonObject {
    val m = mutableMapOf<String, JsonElement>("name" to JsonPrimitive(name))
    when (this) {
        is Filter.Header -> m["type"] = JsonPrimitive("header")
        is Filter.Separator -> m["type"] = JsonPrimitive("separator")
        is Filter.Select<*> -> {
            m["type"] = JsonPrimitive("select")
            m["values"] = JsonArray(values.map { JsonPrimitive(it.toString()) })
            m["state"] = JsonPrimitive(state)
        }
        is Filter.Text -> {
            m["type"] = JsonPrimitive("text")
            m["state"] = JsonPrimitive(state)
        }
        is Filter.CheckBox -> {
            m["type"] = JsonPrimitive("checkbox")
            m["state"] = JsonPrimitive(state)
        }
        is Filter.TriState -> {
            m["type"] = JsonPrimitive("tristate")
            m["state"] = JsonPrimitive(state)
        }
        is Filter.Sort -> {
            m["type"] = JsonPrimitive("sort")
            m["values"] = JsonArray(values.map { JsonPrimitive(it) })
            m["state"] = state?.let { JsonObject(mapOf("index" to JsonPrimitive(it.index), "ascending" to JsonPrimitive(it.ascending))) } ?: JsonNull
        }
        is Filter.Group<*> -> {
            m["type"] = JsonPrimitive("group")
            m["filters"] = JsonArray(state.filterIsInstance<Filter<*>>().map { it.toJson() })
        }
        else -> m["type"] = JsonPrimitive("unknown")
    }
    return JsonObject(m)
}

/** Apply `[{position, value, group?}]` changes from the web UI onto a fresh filter list. */
@Suppress("UNCHECKED_CAST")
fun FilterList.applyChanges(changes: JsonArray) {
    for (c in changes) {
        val o = c.jsonObject
        val pos = o["position"]?.jsonPrimitive?.int ?: continue
        val filter = getOrNull(pos) ?: continue
        applyValue(filter, o["value"] ?: JsonNull, o["group"] as? JsonArray)
    }
}

@Suppress("UNCHECKED_CAST")
private fun applyValue(
    filter: Filter<*>,
    value: JsonElement,
    group: JsonArray?,
) {
    when (filter) {
        is Filter.Select<*> -> (filter as Filter<Int>).state = value.jsonPrimitive.int
        is Filter.Text -> filter.state = value.jsonPrimitive.content
        is Filter.CheckBox -> filter.state = value.jsonPrimitive.booleanOrNull ?: false
        is Filter.TriState -> filter.state = value.jsonPrimitive.int
        is Filter.Sort ->
            filter.state =
                if (value is JsonObject) {
                    Filter.Sort.Selection(value["index"]!!.jsonPrimitive.int, value["ascending"]!!.jsonPrimitive.boolean)
                } else {
                    null
                }
        is Filter.Group<*> -> {
            val kids = filter.state.filterIsInstance<Filter<*>>()
            for (g in group ?: JsonArray(emptyList())) {
                val go = g.jsonObject
                val kid = kids.getOrNull(go["position"]?.jsonPrimitive?.int ?: -1) ?: continue
                applyValue(kid, go["value"] ?: JsonNull, null)
            }
        }
        else -> {}
    }
}

// ---------- preferences ----------

fun Preference.toJson(): JsonObject {
    val type =
        when (this) {
            is SwitchPreferenceCompat -> "switch"
            is CheckBoxPreference -> "checkbox"
            is EditTextPreference -> "text"
            is ListPreference -> "list"
            is MultiSelectListPreference -> "multiselect"
            else -> "info"
        }
    val m =
        mutableMapOf<String, JsonElement>(
            "type" to JsonPrimitive(type),
            "key" to str(key),
            "title" to str(title?.toString()),
            "summary" to str(summary?.toString()),
            "visible" to JsonPrimitive(visible),
            "enabled" to JsonPrimitive(isEnabled),
        )
    val current = runCatching { if (type == "info") null else currentValue }.getOrNull()
    m["value"] = anyToJson(current)
    m["default"] = anyToJson(defaultValue)
    when (this) {
        is ListPreference -> {
            m["entries"] = JsonArray(entries.orEmpty().map { JsonPrimitive(it.toString()) })
            m["entryValues"] = JsonArray(entryValues.orEmpty().map { JsonPrimitive(it.toString()) })
        }
        is MultiSelectListPreference -> {
            m["entries"] = JsonArray(entries.orEmpty().map { JsonPrimitive(it.toString()) })
            m["entryValues"] = JsonArray(entryValues.orEmpty().map { JsonPrimitive(it.toString()) })
        }
        is EditTextPreference -> {
            m["dialogTitle"] = str(dialogTitle?.toString())
            m["dialogMessage"] = str(dialogMessage?.toString())
        }
        else -> {}
    }
    return JsonObject(m)
}

fun anyToJson(v: Any?): JsonElement =
    when (v) {
        null -> JsonNull
        is String -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Collection<*> -> JsonArray(v.map { JsonPrimitive(it.toString()) })
        else -> JsonPrimitive(v.toString())
    }

fun jsonToPrefValue(
    pref: Preference,
    v: JsonElement,
): Any? =
    when (pref) {
        is SwitchPreferenceCompat, is CheckBoxPreference -> v.jsonPrimitive.boolean
        is MultiSelectListPreference -> v.jsonArray.map { it.jsonPrimitive.content }.toMutableSet()
        else -> v.jsonPrimitive.content
    }
