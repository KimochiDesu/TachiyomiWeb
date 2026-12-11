package eu.kanade.presentation.more.onboarding

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.kanade.presentation.more.TachiyomiWebAccountForm

/**
 * Tachiyomi Web: sign in to your Tachiyomi Web server during the welcome setup, so the library syncs
 * from the start. Optional: Next skips it, and the account is in the More tab later.
 */
internal class ServerStep : OnboardingStep {

    override val isComplete: Boolean = true

    @Composable
    override fun Content() {
        TachiyomiWebAccountForm(
            inSetup = true,
            // the setup screen scrolls already
            modifier = Modifier.padding(16.dp),
        )
    }
}
