package eu.kanade.tachiyomi.ui.anime

import android.app.Application
import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.EpisodeRec
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** Tachiyomi Web: how the anime library is filtered, sorted and shown (as the website's anime library sheet). */
object AnimeLibraryOptions {

    enum class Sort(val label: String) {
        TITLE("Alphabetically"),
        UNWATCHED("Unwatched episodes"),
        LAST_WATCHED("Last watched"),
        LATEST("Latest episode"),
        DATE_ADDED("Date added"),
    }

    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("anime_library", Context.MODE_PRIVATE) }

    val sort = mutableStateOf(runCatching { Sort.valueOf(prefs.getString("sort", null) ?: "TITLE") }.getOrDefault(Sort.TITLE))
    val desc = mutableStateOf(prefs.getBoolean("desc", false))
    val unwatched = mutableStateOf(prefs.getBoolean("unwatched", false))
    val started = mutableStateOf(prefs.getBoolean("started", false))
    val completed = mutableStateOf(prefs.getBoolean("completed", false))
    val list = mutableStateOf(prefs.getBoolean("list", false))
    val continueRow = mutableStateOf(prefs.getBoolean("continueRow", true))

    private fun store() {
        prefs.edit()
            .putString("sort", sort.value.name)
            .putBoolean("desc", desc.value)
            .putBoolean("unwatched", unwatched.value)
            .putBoolean("started", started.value)
            .putBoolean("completed", completed.value)
            .putBoolean("list", list.value)
            .putBoolean("continueRow", continueRow.value)
            .apply()
    }

    class Entry(val anime: AnimeRec, val episodes: List<EpisodeRec>, val lastWatched: Long) {
        val unseen = episodes.count { !it.seen }
        val started = episodes.any { it.seen || it.lastSecondSeen > 0 }
        val latest = episodes.maxOfOrNull { if (it.dateUpload > 0) it.dateUpload else it.dateFetch } ?: 0L
    }

    fun apply(all: List<Entry>): List<Entry> {
        val filtered = all
            .filter { !unwatched.value || it.unseen > 0 }
            .filter { !started.value || it.started }
            .filter { !completed.value || it.anime.status == 2 || it.anime.status == 4 }
        val byTitle = compareBy<Entry> { it.anime.title.lowercase() }
        val cmp: Comparator<Entry> = when (sort.value) {
            Sort.TITLE -> byTitle
            Sort.UNWATCHED -> compareBy { it.unseen }
            Sort.LAST_WATCHED -> compareBy { it.lastWatched }
            Sort.LATEST -> compareBy { it.latest }
            Sort.DATE_ADDED -> compareBy { it.anime.dateAdded }
        }
        val ordered = if (desc.value) cmp.reversed() else cmp
        return filtered.sortedWith(ordered.then(byTitle))
    }

    @Composable
    fun Dialog(onDismiss: () -> Unit) {
        AlertDialog(
            onDismissRequest = onDismiss,
            confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
            title = { Text("Anime library") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Heading("Filter")
                    Check("Unwatched", unwatched.value) { unwatched.value = it; store() }
                    Check("Started", started.value) { started.value = it; store() }
                    Check("Completed", completed.value) { completed.value = it; store() }
                    Heading("Sort")
                    Sort.entries.forEach { s ->
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                if (sort.value == s) {
                                    desc.value = !desc.value
                                } else {
                                    sort.value = s
                                    desc.value = s != Sort.TITLE
                                }
                                store()
                            }.padding(vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (sort.value == s) {
                                Icon(if (desc.value) Icons.Filled.ArrowDownward else Icons.Filled.ArrowUpward, contentDescription = null, modifier = Modifier.size(20.dp))
                            } else {
                                Spacer(Modifier.size(20.dp))
                            }
                            Spacer(Modifier.width(12.dp))
                            Text(s.label)
                        }
                    }
                    Heading("Display")
                    Radio("Grid", !list.value) { list.value = false; store() }
                    Radio("List", list.value) { list.value = true; store() }
                    Check("Show Continue watching", continueRow.value) { continueRow.value = it; store() }
                }
            },
        )
    }

    @Composable
    private fun Heading(text: String) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
    }

    @Composable
    private fun Check(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
        Row(Modifier.fillMaxWidth().clickable { onChange(!value) }, verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = value, onCheckedChange = onChange)
            Text(label)
        }
    }

    @Composable
    private fun Radio(label: String, value: Boolean, onClick: () -> Unit) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onClick), verticalAlignment = Alignment.CenterVertically) {
            RadioButton(selected = value, onClick = onClick)
            Text(label)
        }
    }
}
