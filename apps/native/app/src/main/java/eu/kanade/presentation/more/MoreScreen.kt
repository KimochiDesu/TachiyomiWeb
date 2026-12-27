package eu.kanade.presentation.more

import eu.kanade.tachiyomi.data.anime.TwNsfw
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.PlaylistAdd
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.GetApp
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.NewReleases
import androidx.compose.material.icons.outlined.QueryStats
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.LowPriority
import androidx.compose.material.icons.outlined.Luggage
import androidx.compose.material.icons.outlined.NextPlan
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SettingsRemote
import androidx.compose.material.icons.outlined.Storage
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import tachiyomi.presentation.core.util.collectAsState
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.vectorResource
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.ui.unit.dp
import eu.kanade.presentation.more.settings.widget.BasePreferenceWidget
import eu.kanade.presentation.more.settings.widget.PrefsHorizontalPadding
import eu.kanade.presentation.more.settings.widget.SwitchPreferenceWidget
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebAccountApi
import eu.kanade.presentation.more.settings.widget.TextPreferenceWidget
import eu.kanade.tachiyomi.R
import cafe.adriel.voyager.core.screen.Screen
import eu.kanade.tachiyomi.ui.more.AdminScreen
import eu.kanade.tachiyomi.ui.more.AuthorsScreen
import eu.kanade.tachiyomi.ui.more.DownloadQueueState
import eu.kanade.tachiyomi.ui.more.QuickSearchScreen
import eu.kanade.tachiyomi.ui.more.RemoteScreen
import eu.kanade.tachiyomi.ui.more.SequelsScreen
import eu.kanade.tachiyomi.ui.more.TripScreen
import eu.kanade.tachiyomi.ui.more.UpNextScreen
import tachiyomi.i18n.MR
import tachiyomi.i18n.sy.SYMR
import tachiyomi.presentation.core.components.ScrollbarLazyColumn
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.i18n.pluralStringResource
import tachiyomi.presentation.core.i18n.stringResource

@Composable
fun MoreScreen(
    downloadQueueStateProvider: () -> DownloadQueueState,
    downloadedOnly: Boolean,
    onDownloadedOnlyChange: (Boolean) -> Unit,
    incognitoMode: Boolean,
    onIncognitoModeChange: (Boolean) -> Unit,
    // SY -->
    showNavUpdates: Boolean,
    showNavHistory: Boolean,
    // SY <--
    onClickDownloadQueue: () -> Unit,
    onClickCategories: () -> Unit,
    onClickStats: () -> Unit,
    onClickDataAndStorage: () -> Unit,
    onClickSettings: () -> Unit,
    onClickAbout: () -> Unit,
    onClickBatchAdd: () -> Unit,
    onClickUpdates: () -> Unit,
    onClickHistory: () -> Unit,
    // Tachiyomi Web: the account this device syncs with (empty name when signed out)
    syncAccount: String,
    syncHost: String,
    syncMe: TachiyomiWebAccountApi.Me?,
    syncNewExtensions: Int,
    onClickAccount: () -> Unit,
    onClickSocial: () -> Unit = {},
    onClickReport: () -> Unit = {},
    onClickToday: () -> Unit = {},
    open: (Screen) -> Unit = {},
) {
    val uriHandler = LocalUriHandler.current

    Scaffold { contentPadding ->
        ScrollbarLazyColumn(
            modifier = Modifier.padding(contentPadding),
        ) {
            item {
                // Tachiyomi Web: the way into the NSFW view and out of it, which nothing on the screen gives away
                LogoHeader(onHold = { TwNsfw.show(!TwNsfw.on.value) })
            }
            // Tachiyomi Web: your account, with your picture
            item {
                if (syncAccount.isNotEmpty()) {
                    val shown = syncMe?.displayName?.ifBlank { null } ?: syncAccount
                    BasePreferenceWidget(
                        title = shown,
                        subcomponent = {
                            Text(
                                text = "@$syncAccount · ${syncHost.removePrefix("https://").removePrefix("http://")}",
                                modifier = Modifier.padding(horizontal = PrefsHorizontalPadding),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            TachiyomiWebSyncStatus()
                            // extensions on the server that this app doesn't have yet
                            if (syncNewExtensions > 0) {
                                Text(
                                    text = if (syncNewExtensions == 1) {
                                        "1 extension from your server to install or update"
                                    } else {
                                        "$syncNewExtensions extensions from your server to install or update"
                                    },
                                    modifier = Modifier.padding(horizontal = PrefsHorizontalPadding),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        },
                        icon = {
                            TachiyomiWebAvatar(
                                id = syncMe?.id ?: "",
                                version = syncMe?.avatar ?: 0,
                                name = shown,
                                size = 40.dp,
                                modifier = Modifier.padding(start = PrefsHorizontalPadding),
                            )
                        },
                        onClick = onClickAccount,
                    )
                } else {
                    TextPreferenceWidget(
                        title = "Sign in to Tachiyomi Web",
                        subtitle = "Sync your library with your server",
                        icon = Icons.Outlined.AccountCircle,
                        onPreferenceClick = onClickAccount,
                    )
                }
            }
            // Tachiyomi Web: Social is a bottom tab now (where Anime was)
            item { HorizontalDivider() }
            item {
                SwitchPreferenceWidget(
                    title = stringResource(MR.strings.label_downloaded_only),
                    subtitle = stringResource(MR.strings.downloaded_only_summary),
                    icon = Icons.Outlined.CloudOff,
                    checked = downloadedOnly,
                    onCheckedChanged = onDownloadedOnlyChange,
                )
            }
            item {
                SwitchPreferenceWidget(
                    title = stringResource(MR.strings.pref_incognito_mode),
                    subtitle = stringResource(MR.strings.pref_incognito_mode_summary),
                    icon = ImageVector.vectorResource(R.drawable.ic_glasses_24dp),
                    checked = incognitoMode,
                    onCheckedChanged = onIncognitoModeChange,
                )
            }

            item { HorizontalDivider() }

            // Tachiyomi Web: the website's Today
            item {
                TextPreferenceWidget(
                    title = "Today",
                    subtitle = "Where you stopped, what's new and what comes out",
                    icon = Icons.Outlined.WbSunny,
                    onPreferenceClick = onClickToday,
                )
            }

            fun page(title: String, subtitle: String?, icon: ImageVector, screen: () -> Screen) = item(key = title) {
                TextPreferenceWidget(title = title, subtitle = subtitle, icon = icon, onPreferenceClick = { open(screen()) })
            }
            page("Search everything", "Your library, people and every page of the app", Icons.Outlined.Search) { QuickSearchScreen() }
            if (syncAccount.isNotEmpty()) {
                page("Up next", "What you want to read or watch next, in your order", Icons.Outlined.LowPriority) { UpNextScreen() }
                page("Remote", "For the player on your computer or TV", Icons.Outlined.SettingsRemote) { RemoteScreen() }
                page("Sequels and anime", "Of what you finished and read", Icons.Outlined.NextPlan) { SequelsScreen() }
                page("Authors you follow", null, Icons.Outlined.FavoriteBorder) { AuthorsScreen() }
            }
            page("Ready for a trip", "Chapters for when there's no connection", Icons.Outlined.Luggage) { TripScreen() }
            if (syncMe?.admin == true) page("Admin", "Invite links, people and your server", Icons.Outlined.AdminPanelSettings) { AdminScreen() }
            item { HorizontalDivider() }

            // SY -->
            if (!showNavUpdates) {
                item {
                    TextPreferenceWidget(
                        title = stringResource(MR.strings.label_recent_updates),
                        icon = Icons.Outlined.NewReleases,
                        onPreferenceClick = onClickUpdates,
                    )
                }
            }
            if (!showNavHistory) {
                item {
                    TextPreferenceWidget(
                        title = stringResource(MR.strings.label_recent_manga),
                        icon = Icons.Outlined.History,
                        onPreferenceClick = onClickHistory,
                    )
                }
            }
            // SY <--

            item {
                val downloadQueueState = downloadQueueStateProvider()
                TextPreferenceWidget(
                    title = stringResource(MR.strings.label_download_queue),
                    subtitle = when (downloadQueueState) {
                        DownloadQueueState.Stopped -> null
                        is DownloadQueueState.Paused -> {
                            val pending = downloadQueueState.pending
                            if (pending == 0) {
                                stringResource(MR.strings.paused)
                            } else {
                                "${stringResource(MR.strings.paused)} • ${
                                    pluralStringResource(
                                        MR.plurals.download_queue_summary,
                                        count = pending,
                                        pending,
                                    )
                                }"
                            }
                        }
                        is DownloadQueueState.Downloading -> {
                            val pending = downloadQueueState.pending
                            pluralStringResource(MR.plurals.download_queue_summary, count = pending, pending)
                        }
                    },
                    icon = Icons.Outlined.GetApp,
                    onPreferenceClick = onClickDownloadQueue,
                )
            }
            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.categories),
                    icon = Icons.AutoMirrored.Outlined.Label,
                    onPreferenceClick = onClickCategories,
                )
            }
            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.label_stats),
                    icon = Icons.Outlined.QueryStats,
                    onPreferenceClick = onClickStats,
                )
            }
            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.label_data_storage),
                    icon = Icons.Outlined.Storage,
                    onPreferenceClick = onClickDataAndStorage,
                )
            }
            // SY -->
            item {
                TextPreferenceWidget(
                    title = stringResource(SYMR.strings.eh_batch_add),
                    icon = Icons.AutoMirrored.Outlined.PlaylistAdd,
                    onPreferenceClick = onClickBatchAdd,
                )
            }
            // SY <--

            item { HorizontalDivider() }

            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.label_settings),
                    icon = Icons.Outlined.Settings,
                    onPreferenceClick = onClickSettings,
                )
            }
            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.pref_category_about),
                    icon = Icons.Outlined.Info,
                    onPreferenceClick = onClickAbout,
                )
            }
            item {
                TextPreferenceWidget(
                    title = "Report a problem",
                    subtitle = "Tell the people who run your server",
                    icon = Icons.Outlined.BugReport,
                    onPreferenceClick = onClickReport,
                )
            }
            item {
                TextPreferenceWidget(
                    title = stringResource(MR.strings.label_help),
                    icon = Icons.AutoMirrored.Outlined.HelpOutline,
                    onPreferenceClick = { uriHandler.openUri("https://github.com/KimochiDesu/TachiyomiWeb/blob/main/docs/setup.md") },
                )
            }
        }
    }
}

/** Tachiyomi Web: when the library last synced, or why the last sync failed. */
@Composable
private fun TachiyomiWebSyncStatus() {
    val prefs = remember { Injekt.get<eu.kanade.domain.sync.SyncPreferences>() }
    val lastSync by prefs.lastSyncTimestamp.collectAsState()
    val error by prefs.lastSyncError.collectAsState()
    val errorAt by prefs.lastSyncErrorAt.collectAsState()
    val failed = error.isNotBlank() && errorAt > lastSync
    // "just now", "5 minutes ago", "yesterday" mid-sentence; a date ("Dec 10") as it is
    @Composable
    fun timeText(millis: Long) = eu.kanade.presentation.util.relativeTimeSpanString(millis).let { text ->
        if (text.first().isUpperCase() && text.getOrNull(1)?.isLowerCase() == true && text.none { it.isDigit() }) {
            text.replaceFirstChar { it.lowercase() }
        } else {
            text
        }
    }
    Text(
        text = when {
            failed -> "Last sync failed ${timeText(errorAt)}: $error"
            lastSync == 0L -> "Not synced yet"
            else -> "Synced ${timeText(lastSync)}"
        },
        modifier = Modifier.padding(horizontal = PrefsHorizontalPadding),
        style = MaterialTheme.typography.bodySmall,
        color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
