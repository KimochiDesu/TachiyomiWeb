package eu.kanade.tachiyomi.ui.more

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.TravelExplore
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.Navigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.more.TachiyomiWebAccountScreen
import eu.kanade.presentation.more.TachiyomiWebAvatar
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.ui.anime.AnimeDownloadsScreen
import eu.kanade.tachiyomi.ui.anime.AnimeGlobalSearchScreen
import eu.kanade.tachiyomi.ui.anime.SeasonScreen
import eu.kanade.tachiyomi.ui.anime.SeriesCover
import eu.kanade.tachiyomi.ui.anime.SocialChatScreen
import eu.kanade.tachiyomi.ui.anime.SocialScreen
import eu.kanade.tachiyomi.ui.anime.openSeries
import eu.kanade.tachiyomi.ui.browse.source.SourceHealthScreen
import eu.kanade.tachiyomi.ui.browse.source.globalsearch.GlobalSearchScreen
import eu.kanade.tachiyomi.ui.category.CategoryScreen
import eu.kanade.tachiyomi.ui.download.DownloadQueueScreen
import eu.kanade.tachiyomi.ui.home.HomeScreen
import eu.kanade.tachiyomi.ui.setting.SettingsScreen
import eu.kanade.tachiyomi.ui.stats.StatsScreen
import eu.kanade.tachiyomi.ui.stats.WrappedScreen
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tachiyomi.domain.manga.interactor.GetFavorites
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import cafe.adriel.voyager.core.screen.Screen as VoyagerScreen

/** A page of the app, [also]: other words that find it; [server]: only signed in, [admin]: only for admins. */
private class Place(val title: String, val also: String = "", val server: Boolean = false, val admin: Boolean = false, val tab: HomeScreen.Tab? = null, val screen: (() -> VoyagerScreen)? = null)

private val PLACES = listOf(
    Place("Library", tab = HomeScreen.Tab.Library()),
    Place("Updates", "new chapters", tab = HomeScreen.Tab.Updates),
    Place("History", "read", tab = HomeScreen.Tab.History),
    Place("Browse", "sources", tab = HomeScreen.Tab.Browse()),
    Place("Extensions", "install", tab = HomeScreen.Tab.Browse(toExtensions = true)),
    Place("Today", "new continue airing") { TodayScreen() },
    Place("Up next", "queue plan to read later watch", server = true) { UpNextScreen() },
    Place("Remote", "computer tv player", server = true) { RemoteScreen() },
    Place("Ready for a trip", "offline download travel flight") { TripScreen() },
    Place("Authors you follow", "mangaka artist", server = true) { AuthorsScreen() },
    Place("Sequels", "next season", server = true) { SequelsScreen() },
    Place("Anime of your manga", "adaptation", server = true) { SequelsScreen(adapted = true) },
    Place("This season's anime", "airing new", server = true) { SeasonScreen() },
    Place("Episode reminders", "airing notification", server = true) { SeasonScreen(reminders = true) },
    Place("Find an anime from a screenshot", "picture image scene") { AnimeGlobalSearchScreen(scene = true) },
    Place("Social", "friends chat people", server = true) { SocialScreen() },
    Place("Download queue", "downloads") { DownloadQueueScreen },
    Place("Anime downloads", "episodes") { AnimeDownloadsScreen() },
    Place("Categories") { CategoryScreen() },
    Place("Source health", "broken") { SourceHealthScreen() },
    Place("Statistics", "streak genres habits") { StatsScreen() },
    Place("Your year", "wrapped") { WrappedScreen() },
    Place("Your week", "wrapped recap") { WrappedScreen(week = true) },
    Place("Admin", "invite server people groups backup", server = true, admin = true) { AdminScreen() },
    Place("Account", "password picture name sign in") { TachiyomiWebAccountScreen() },
    Place("Report a problem", "bug debug") { ReportProblemScreen() },
    Place("Settings") { SettingsScreen() },
    Place("Appearance settings", "theme color dark tabs") { SettingsScreen(SettingsScreen.Destination.Appearance) },
    Place("Library settings", "updates notifications") { SettingsScreen(SettingsScreen.Destination.Library) },
    Place("Reader settings", "reading mode") { SettingsScreen(SettingsScreen.Destination.Reader) },
    Place("Download settings", "wifi ahead") { SettingsScreen(SettingsScreen.Destination.Downloads) },
    Place("Browse settings", "languages repositories") { SettingsScreen(SettingsScreen.Destination.Browse) },
    Place("Tracking settings", "anilist myanimelist") { SettingsScreen(SettingsScreen.Destination.Tracking) },
    Place("Data and storage", "backup restore space") { SettingsScreen(SettingsScreen.Destination.DataAndStorage) },
    Place("About", "version update") { SettingsScreen(SettingsScreen.Destination.About) },
)

private class Hit(val key: String, val title: String, val sub: String, val icon: ImageVector? = null, val series: TwSocial.Series? = null, val person: TwSocial.Person? = null, val go: (Navigator) -> Unit)

/** What has all the typed words, those that begin with them first. */
internal fun <T> matching(list: List<T>, query: String, most: Int, name: (T) -> String): List<T> {
    val q = TwAniList.fold(query)
    if (q.isEmpty()) return emptyList()
    val words = q.split(' ')
    return list.map { it to TwAniList.fold(name(it)) }.filter { (_, n) -> words.all { it in n } }.sortedBy { (_, n) -> !n.startsWith(q) }.take(most).map { it.first }
}

/** Tachiyomi Web: your library, people and every page of the app in one box (the website's Ctrl+K). */
class QuickSearchScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val social by TwSocial.state.collectAsState()
        var q by rememberSaveable { mutableStateOf("") }
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        val library by produceState(emptyList<TwSocial.Series>()) {
            value = withContext(Dispatchers.IO) {
                val shown = TwNsfw.now()
                Injekt.get<GetFavorites>().await().filter { shown.manga(it.id, it.source) }.map { TwSocial.seriesOf(it) } + AnimeLibrary.shownLibrary().map { TwSocial.seriesOf(it) }
            }
        }
        val signedIn = AnimeSync.enabled
        val hits = remember(q, library, social) {
            val chats = if (!signedIn || !social.available) {
                emptyList()
            } else {
                listOf(Hit("everyone", "Everyone", "Chat", Icons.Outlined.Groups) { it.push(SocialChatScreen(TwSocial.EVERYONE)) }) +
                    social.groups.orEmpty().map { g -> Hit(g.id, g.name, "Group", Icons.Outlined.Group) { it.push(SocialChatScreen(g.id)) } } +
                    social.people.filter { it.id != social.me }.map { p -> Hit(p.id, p.name, "Chat", person = p) { it.push(SocialChatScreen(p.id)) } }
            }
            buildList {
                matching(library, q, 8) { it.title }.forEach { s ->
                    add(Hit("${s.kind} ${s.sourceId} ${s.url}", s.title, if (s.kind == "anime") "Anime" else "Manga", series = s) { nav -> scope.launch { runCatching { openSeries(nav, context, s) }.onFailure { context.toast(it.message) } } })
                }
                addAll(matching(chats, q, 5) { "${it.title} ${it.person?.user.orEmpty()}" })
                matching(PLACES.filter { (signedIn || !it.server) && (social.admin || !it.admin) }, q, 5) { "${it.title} ${it.also}" }.forEach { p ->
                    add(
                        Hit("page ${p.title}", p.title, "Go to", Icons.Outlined.NorthEast) { nav ->
                            if (p.tab != null) {
                                nav.popUntilRoot()
                                scope.launch { HomeScreen.openTab(p.tab) }
                            } else {
                                nav.push(p.screen!!())
                            }
                        },
                    )
                }
                val typed = q.trim()
                if (typed.isNotEmpty()) {
                    add(Hit("manga sources", "Search manga sources for “$typed”", "Browse", Icons.Outlined.TravelExplore) { it.push(GlobalSearchScreen(typed)) })
                    add(Hit("anime sources", "Search anime sources for “$typed”", "Anime", Icons.Outlined.TravelExplore) { it.push(AnimeGlobalSearchScreen(typed)) })
                }
            }
        }
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        TextField(
                            value = q, onValueChange = { q = it }, singleLine = true,
                            placeholder = { Text("A series, a person or a page", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                            keyboardActions = KeyboardActions(onGo = { hits.firstOrNull()?.go?.invoke(navigator) }),
                            colors = TextFieldDefaults.colors(focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent),
                            modifier = Modifier.fillMaxWidth().focusRequester(focus),
                        )
                    },
                    actions = { if (q.isNotEmpty()) IconButton(onClick = { q = "" }) { Icon(Icons.Outlined.Close, contentDescription = "Clear") } },
                )
            },
        ) { padding ->
            LazyColumn(Modifier.padding(padding).imePadding(), contentPadding = PaddingValues(vertical = 8.dp)) {
                if (q.isBlank()) item { Muted("Type a few letters of a series in your library, a person, or a page such as Remote or Reader settings.") }
                items(hits, key = { it.key }) { h ->
                    Row(Modifier.fillMaxWidth().clickable { h.go(navigator) }.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        when {
                            h.series != null -> SeriesCover(h.series, Modifier.width(40.dp))
                            h.person != null -> TachiyomiWebAvatar(h.person.id, h.person.avatar, h.person.name, 40.dp)
                            h.icon != null -> Icon(h.icon, contentDescription = null, Modifier.width(40.dp), tint = MaterialTheme.colorScheme.primary)
                        }
                        Column(Modifier.padding(start = 14.dp)) {
                            Text(h.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(h.sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}
