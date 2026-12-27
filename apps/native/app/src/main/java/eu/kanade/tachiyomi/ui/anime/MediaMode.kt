package eu.kanade.tachiyomi.ui.anime

import android.app.Application
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.novel.TwNovels
import eu.kanade.tachiyomi.data.novel.isNovel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** What Library, Updates, History and Browse show. */
enum class Media(val label: String) { MANGA("Manga"), ANIME("Anime"), NOVELS("Novels") }

/**
 * Tachiyomi Web: whether Library, Updates, History and Browse show manga, anime or novels. One switch for all four,
 * flipped with the button beside the Library title or by tapping Library again; remembered on this phone. Novels are
 * manga with a source of their own kind, so they have the manga's screens; they join in once the server has a source.
 */
object MediaMode {
    private val prefs by lazy {
        Injekt.get<Application>().getSharedPreferences("tw_media_mode", 0)
    }

    val shown: MutableState<Media> by lazy {
        // "anime" is what it was called when there were two
        mutableStateOf(Media.entries.find { it.name == prefs.getString("shown", null) } ?: if (prefs.getBoolean("anime", false)) Media.ANIME else Media.MANGA)
    }

    val anime get() = shown.value == Media.ANIME
    val novels get() = shown.value == Media.NOVELS

    val next: Media get() = when (shown.value) {
        Media.MANGA -> Media.ANIME
        Media.ANIME -> if (TwNovels.sources.value.isEmpty()) Media.MANGA else Media.NOVELS
        Media.NOVELS -> Media.MANGA
    }

    fun toggle() {
        shown.value = next
        prefs.edit().putString("shown", shown.value.name).apply()
    }

    /** Whether a source's entries are on the side shown (for the screens manga and novels share). */
    fun has(source: Long) = isNovel(source) == novels

    /** Which entries those screens list, by id and source: the ones [TwNsfw] shows, on this side. */
    val entries: Flow<(Long, Long) -> Boolean> get() = combine(TwNsfw.shown, snapshotFlow { novels }) { tags, novels ->
        { id, source -> tags.manga(id, source) && isNovel(source) == novels }
    }
}

/** The "Manga ⇄" button next to the Library title: says what's shown, tapping it switches to the next. */
@Composable
fun MediaModeButton(modifier: Modifier = Modifier) {
    AssistChip(
        onClick = MediaMode::toggle,
        label = { Text(MediaMode.shown.value.label) },
        trailingIcon = {
            Icon(Icons.Outlined.SwapHoriz, contentDescription = "Switch to ${MediaMode.next.label.lowercase()}", Modifier.size(18.dp))
        },
        modifier = modifier,
    )
}

/** A screen title with the button after it. */
@Composable
fun TitleWithMediaMode(title: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(title, maxLines = 1)
        Spacer(Modifier.width(10.dp))
        MediaModeButton()
    }
}
