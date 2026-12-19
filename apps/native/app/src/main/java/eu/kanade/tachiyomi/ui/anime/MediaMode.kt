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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: whether Library, Updates, History and Browse show manga or anime. One switch for all four,
 * flipped with the button beside the Library title or by tapping Library again; remembered on this phone.
 */
object MediaMode {
    private val prefs by lazy {
        Injekt.get<Application>().getSharedPreferences("tw_media_mode", 0)
    }

    val anime: MutableState<Boolean> by lazy { mutableStateOf(prefs.getBoolean("anime", false)) }

    fun set(anime: Boolean) {
        this.anime.value = anime
        prefs.edit().putBoolean("anime", anime).apply()
    }

    fun toggle() = set(!anime.value)
}

/** The "Manga ⇄" / "Anime ⇄" button next to the Library title: says what's shown, tapping it switches. */
@Composable
fun MediaModeButton(modifier: Modifier = Modifier) {
    val anime = MediaMode.anime.value
    AssistChip(
        onClick = MediaMode::toggle,
        label = { Text(if (anime) "Anime" else "Manga") },
        trailingIcon = {
            Icon(Icons.Outlined.SwapHoriz, contentDescription = "Switch to ${if (anime) "manga" else "anime"}", Modifier.size(18.dp))
        },
        modifier = modifier,
    )
}

/** A screen title with the Manga/Anime button after it. */
@Composable
fun TitleWithMediaMode(title: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(title, maxLines = 1)
        Spacer(Modifier.width(10.dp))
        MediaModeButton()
    }
}
