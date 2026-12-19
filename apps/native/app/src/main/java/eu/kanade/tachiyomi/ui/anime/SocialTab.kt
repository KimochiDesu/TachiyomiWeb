package eu.kanade.tachiyomi.ui.anime

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import cafe.adriel.voyager.navigator.tab.LocalTabNavigator
import cafe.adriel.voyager.navigator.tab.TabOptions
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.presentation.util.Tab
import eu.kanade.core.preference.asState
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: Social as a bottom tab (where Anime was; anime now lives in Library, Updates, History and Browse
 * behind the Manga/Anime switch). Shown only when signed in to a Tachiyomi Web server.
 */
data object SocialTab : Tab {

    override val options: TabOptions
        @Composable
        get() {
            val isSelected = LocalTabNavigator.current.current.key == key
            return TabOptions(
                index = 4u,
                title = "Social",
                icon = rememberVectorPainter(if (isSelected) Icons.Filled.Groups else Icons.Outlined.Groups),
            )
        }

    @Composable
    override fun isEnabled(): Boolean {
        val scope = rememberCoroutineScope()
        val prefs = remember { Injekt.get<SyncPreferences>() }
        val token = remember { prefs.clientAPIKey.asState(scope) }
        return token.value.isNotBlank()
    }

    @Composable
    override fun Content() {
        remember { SocialScreen(inTab = true) }.Content()
    }
}
