package eu.kanade.tachiyomi.ui.more

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.text.format.Formatter
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.more.TachiyomiWebAccountScreen
import eu.kanade.presentation.more.TachiyomiWebAvatar
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.data.anime.TwServer
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.data.anime.objects
import eu.kanade.tachiyomi.data.anime.strings
import eu.kanade.tachiyomi.data.anime.text
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.screens.LoadingScreen
import java.text.DateFormat
import java.util.Date

private const val MAIN = "main"
private val USES = listOf(1, 2, 3, 5, 10, 25)
private val DAYS = listOf(1, 3, 7, 14, 30)

private fun stamp(t: Long) = if (t > 0) DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(t)) else "never"
private fun ago(t: Long) = if (t > 0) TwAniList.inText(t).let { if (it == "now") "just now" else it } else ""
private fun many(n: Int, what: String) = "$n $what${if (n == 1) "" else "s"}"

/**
 * Tachiyomi Web: for admins, the website's admin page: invite links, people and their groups, problem reports, sources
 * that fail, extension updates and backups. The server only answers admins (server/admin.mjs). Accounts themselves are
 * under Account; announcements are written in Social.
 */
class AdminScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var data by remember { mutableStateOf<JSONObject?>(null) }
        var invites by remember { mutableStateOf(emptyList<JSONObject>()) }
        var problems by remember { mutableStateOf(emptyList<JSONObject>()) }
        var errors by remember { mutableStateOf(emptyList<JSONObject>()) }
        var error by remember { mutableStateOf<String?>(null) }
        var round by remember { mutableIntStateOf(0) }
        var busy by remember { mutableStateOf(false) }
        var inviting by remember { mutableStateOf(false) }
        var limiting by remember { mutableStateOf(false) }
        // a group's id, "" for a new one
        var editing by remember { mutableStateOf<String?>(null) }
        var asking by remember { mutableStateOf<Pair<String, suspend () -> Unit>?>(null) }
        LaunchedEffect(round) {
            runCatching {
                data = TwServer.call("/__admin/overview")
                invites = objects(TwServer.call("/__admin/invites").optJSONArray("invites"))
                problems = objects(TwServer.call("/__admin/problems").optJSONArray("problems"))
                errors = objects(TwServer.call("/__admin/errors").optJSONArray("items"))
            }.onSuccess { error = null }.onFailure { error = it.message }
            // while something is being checked, look again until it's done
            if (data?.optJSONObject("extensionUpdates")?.optBoolean("running") == true || data?.optJSONObject("sourceChecks")?.optBoolean("running") == true) {
                delay(4000)
                round++
            }
        }
        fun act(done: String? = null, block: suspend () -> Unit) {
            busy = true
            scope.launch {
                runCatching { block() }.onSuccess { done?.let { context.toast(it) } }.onFailure { context.toast(it.message) }
                busy = false
                round++
            }
        }
        Scaffold(
            topBar = {
                AppBar(
                    title = "Admin", navigateUp = navigator::pop, scrollBehavior = it,
                    actions = { IconButton(onClick = { round++ }) { Icon(Icons.Outlined.Refresh, contentDescription = "Refresh") } },
                )
            },
        ) { padding ->
            val d = data
            if (d == null) {
                error?.let { Muted(it, Modifier.padding(padding)) } ?: LoadingScreen(Modifier.padding(padding))
                return@Scaffold
            }
            val users = objects(d.optJSONArray("users"))
            val groups = objects(d.optJSONArray("groups"))
            fun groupName(id: String?) = groups.find { it.optString("id") == id }?.optString("name") ?: "a deleted group"
            fun size(n: Long) = Formatter.formatShortFileSize(context, n)
            val server = d.getJSONObject("server")
            val runner = d.getJSONObject("runner")
            LazyColumn(contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = 32.dp)) {
                error?.let { item { Text(it, Modifier.padding(16.dp), color = MaterialTheme.colorScheme.error) } }
                item {
                    Head("Server")
                    Line("Version ${server.optString("version")}, up since ${stamp(server.optLong("startedAt"))}", "${d.optInt("online")} of ${many(users.size, "person").replace("persons", "people")} online · ${size(objects(d.optJSONArray("storage")).sumOf { it.optLong("size") })} on disk · ${size(server.optLong("memory"))} of memory")
                    val fine = runner.optString("status") == "running"
                    Line(if (fine) "The extension runner is running" else "The extension runner isn't running (${runner.optString("status")})", listOfNotNull(runner.text("error"), runner.optLong("memory").takeIf { it > 0 }?.let { "${size(it)} of ${runner.optString("memoryLimit")}" }).joinToString(" · "), bad = !fine)
                }
                item {
                    Head("Invite links") { FilledTonalButton(onClick = { inviting = true }) { Text("New link") } }
                    if (invites.isEmpty()) Line("No invite links", "An invite link lets someone make their own account: they pick the name and password.")
                    invites.forEach { i ->
                        val used = strings(i.optJSONArray("used"))
                        val open = i.optBoolean("open")
                        val link = AnimeSync.websiteUrl("/__invite/${i.optString("token")}")
                        val joined = if (used.isEmpty()) "" else " · joined: ${used.joinToString()}"
                        Line(
                            "${i.text("note") ?: "Invite link"} · ${used.size} of ${i.optInt("uses")} used" + if (i.optString("group", MAIN) == MAIN) "" else " · for ${groupName(i.optString("group"))}",
                            when {
                                open -> "Works until ${stamp(i.optLong("expires"))}"
                                i.optBoolean("revoked") -> "Taken back"
                                used.size >= i.optInt("uses") -> "Used up"
                                else -> "Expired"
                            } + joined,
                        ) {
                            if (open) {
                                IconButton(onClick = { copy(context, link) }) { Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy link") }
                                IconButton(onClick = { share(context, link) }) { Icon(Icons.Outlined.Share, contentDescription = "Share link") }
                                IconButton(onClick = { act("The link doesn't work any more") { TwServer.call("/__admin/invites/${i.optString("id")}", method = "DELETE") } }) { Icon(Icons.Outlined.Delete, contentDescription = "Take back") }
                            }
                        }
                    }
                }
                item {
                    Head("People") { TextButton(onClick = { navigator.push(TachiyomiWebAccountScreen()) }) { Text("Manage") } }
                    users.forEach { u ->
                        val name = u.text("displayName") ?: u.optString("name")
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                            TachiyomiWebAvatar(u.optString("id"), u.optLong("avatar"), name, 36.dp)
                            Column {
                                Text(name + if (u.optBoolean("admin")) " · admin" else if (groups.size > 1) " · ${groupName(u.optString("group"))}" else "")
                                Text(if (u.optBoolean("online")) TwSocial.onlineText(strings(u.optJSONArray("on"))) else if (u.optLong("lastSeen") > 0) "Last seen ${ago(u.optLong("lastSeen"))}" else "Not seen since the server started", style = MaterialTheme.typography.bodySmall, color = if (u.optBoolean("online")) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
                item {
                    Head("Groups of people") { FilledTonalButton(onClick = { editing = "" }) { Text("New group") } }
                    groups.forEach { g ->
                        val id = g.optString("id")
                        val names = users.filter { !it.optBoolean("admin") && it.optString("group") == id }.map { it.text("displayName") ?: it.optString("name") }
                        Line(g.optString("name"), names.joinToString().ifEmpty { "Nobody" } + (if (id == MAIN) ". New accounts start here." else "") + strings(g.optJSONArray("hidden")).size.let { if (it > 0) (if (id == MAIN) " " else ". ") + "${many(it, "extension")} hidden from them." else "" }) {
                            IconButton(onClick = { editing = id }) { Icon(Icons.Outlined.Edit, contentDescription = "Change ${g.optString("name")}") }
                            if (id != MAIN) IconButton(onClick = { asking = "Delete the group ${g.optString("name")}? Its people go back to the main one." to { TwServer.call("/__admin/groups/$id", method = "DELETE") } }) { Icon(Icons.Outlined.Delete, contentDescription = "Delete ${g.optString("name")}") }
                        }
                    }
                    Muted("People see only those in their own group, and the admins. Admins see everyone.")
                }
                if (problems.isNotEmpty()) {
                    item {
                        Head("Problem reports")
                        problems.forEach { p ->
                            Line(p.optString("text"), "${p.optString("name")} · ${p.optString("app")} · ${stamp(p.optLong("at"))}. The whole report is on the website.") {
                                IconButton(onClick = { asking = "Delete this report?" to { TwServer.call("/__admin/problems/${p.optString("id")}", method = "DELETE") } }) { Icon(Icons.Outlined.Delete, contentDescription = "Delete the report") }
                            }
                        }
                    }
                }
                item {
                    Head("Errors people ran into") { if (errors.isNotEmpty()) TextButton(onClick = { act { TwServer.call("/__admin/errors", method = "DELETE") } }) { Text("Clear") } }
                    if (errors.isEmpty()) Line("None since you last cleared this", "They come by themselves; nobody has to report anything.")
                    errors.take(20).forEach { x ->
                        var open by remember(x.optString("text")) { mutableStateOf(false) }
                        Column(Modifier.clickable { open = !open }) {
                            Line(x.optString("text").let { if (open) it else it.substringBefore('\n') }, "${many(x.optInt("count"), "time")}, ${strings(x.optJSONArray("who")).take(3).joinToString()} · ${x.optString("page")} · version ${x.optString("version")} · ${ago(x.optLong("last"))}")
                        }
                    }
                }
                item {
                    val failing = objects(d.optJSONArray("failing"))
                    Head("Sources that failed today")
                    if (failing.isEmpty()) Line("No source failed in the last 24 hours")
                    failing.forEach { f -> Line("${f.text("name") ?: "Source ${f.optString("sourceId")}"} · ${many(f.optInt("count"), "time")}", listOfNotNull(ago(f.optLong("last")), f.text("lastError")).joinToString(" · ")) }
                    val checks = d.optJSONObject("sourceChecks") ?: JSONObject()
                    if (!checks.optBoolean("off")) {
                        Line("Tell admins when a source breaks", if (checks.optBoolean("running")) "Checking now" else "Checked once a day. Last: ${stamp(checks.optLong("lastRun"))}") {
                            Switch(checks.optBoolean("enabled"), enabled = !busy, onCheckedChange = { on -> act { TwServer.call("/__admin/source-checks", JSONObject().put("enabled", on)) } })
                        }
                        Go("Check now", !busy && !checks.optBoolean("running")) { act { TwServer.call("/__admin/source-checks/run", method = "POST") } }
                    }
                }
                item {
                    val ext = d.getJSONObject("extensionUpdates")
                    Head("Extensions")
                    if (ext.optBoolean("off")) {
                        Line("Updates are turned off on this server")
                    } else {
                        Line("Update extensions by themselves", if (ext.optBoolean("running")) "Checking now" else "Last checked: ${stamp(ext.optLong("lastRun"))}") {
                            Switch(ext.optBoolean("enabled"), enabled = !busy, onCheckedChange = { on -> act { TwServer.call("/__admin/extension-updates", JSONObject().put("enabled", on)) } })
                        }
                        Go("Check now", !busy && !ext.optBoolean("running")) { act { TwServer.call("/__admin/extension-updates/run", method = "POST") } }
                        objects(ext.optJSONArray("log")).take(10).forEach { l ->
                            val ok = l.optBoolean("ok")
                            Line("${l.optString("name")} ${l.optString("from")} to ${l.optString("to")}", stamp(l.optLong("at")) + if (ok) "" else " · didn't update: ${l.optString("error")}", bad = !ok)
                        }
                    }
                }
                d.optJSONObject("books")?.let { b ->
                    item {
                        val limit = b.optInt("limitMb")
                        Head("People's books") { TextButton(onClick = { limiting = true }) { Text("Change") } }
                        Line(if (limit == 0) "The server keeps no books" else "Each person has $limit MB for books on the server", "EPUB and PDF files people add on the website, for their app and other browsers. Up to ${size(b.optLong("maxSize"))} a book, in ${b.optString("dir")}")
                    }
                }
                item {
                    val b = d.getJSONObject("backups")
                    Head("Backups")
                    Line(if (b.optBoolean("off")) "Nightly backups are off" else "Next backup ${stamp(b.optLong("nextAt"))}", "The newest ${b.optInt("keep")} are kept")
                    Go("Back up now", !busy) { act("Backup made") { TwServer.call("/__admin/backup", method = "POST") } }
                    objects(b.optJSONArray("backups")).forEach { x -> Line(x.optString("name"), size(x.optLong("size"))) }
                }
            }
            if (inviting) {
                InviteDialog(groups, onClose = { inviting = false }) { body ->
                    val i = TwServer.call("/__admin/invites", body).getJSONObject("invite")
                    inviting = false
                    round++
                    copy(context, AnimeSync.websiteUrl("/__invite/${i.optString("token")}"))
                }
            }
            if (limiting) {
                var limit by remember { mutableStateOf("${d.optJSONObject("books")?.optInt("limitMb")}") }
                val number = limit.toIntOrNull()?.takeIf { it in 0..10_000_000 }
                SaveDialog("Space for each person's books", "Save", number != null, { limiting = false }, {
                    TwServer.call("/__admin/books", JSONObject().put("limitMb", number))
                    limiting = false
                    round++
                }) {
                    OutlinedTextField(limit, { limit = it }, label = { Text("MB") }, isError = number == null, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                    Text("1000 MB is about 1 GB. With 0 the server takes none, and new books stay on the device they were added on. A lower number deletes nothing.", style = MaterialTheme.typography.bodySmall)
                }
            }
            editing?.let { id ->
                val group = groups.find { it.optString("id") == id }
                GroupDialog(id, group?.optString("name").orEmpty(), strings(group?.optJSONArray("hidden")).toSet(), objects(d.optJSONArray("installed")), users.filter { !it.optBoolean("admin") }, onClose = { editing = null }) { body ->
                    TwServer.call("/__admin/groups" + if (id.isEmpty()) "" else "/$id", body)
                    editing = null
                    round++
                }
            }
        }
        asking?.let { (question, block) ->
            AlertDialog(
                onDismissRequest = { asking = null },
                text = { Text(question) },
                confirmButton = {
                    TextButton(onClick = {
                        asking = null
                        act(block = block)
                    }) { Text("Delete") }
                },
                dismissButton = { TextButton(onClick = { asking = null }) { Text("Cancel") } },
            )
        }
    }

    private fun copy(context: Context, link: String) {
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Invite link", link))
        context.toast("Invite link copied")
    }

    private fun share(context: Context, link: String) =
        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link).putExtra(Intent.EXTRA_SUBJECT, "Join me on Tachiyomi Web"), null))

    @Composable
    private fun Head(text: String, action: @Composable () -> Unit = {}) {
        HorizontalDivider(Modifier.padding(top = 8.dp))
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
            action()
        }
    }

    @Composable
    private fun Line(title: String, sub: String = "", bad: Boolean = false, trailing: @Composable () -> Unit = {}) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, color = if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
                if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            trailing()
        }
    }

    @Composable
    private fun Go(text: String, enabled: Boolean, onClick: () -> Unit) = FilledTonalButton(onClick, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), enabled = enabled) { Text(text) }

    /** Saves with [save], and says why when it couldn't. */
    @Composable
    private fun SaveDialog(title: String, button: String, ready: Boolean, onClose: () -> Unit, save: suspend () -> Unit, content: @Composable () -> Unit) {
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        var busy by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = onClose,
            title = { Text(title) },
            text = { Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) { content() } },
            confirmButton = {
                TextButton(enabled = ready && !busy, onClick = {
                    busy = true
                    scope.launch {
                        runCatching { save() }.onFailure { context.toast(it.message) }
                        busy = false
                    }
                }) { Text(button) }
            },
            dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
        )
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    private fun Choice(title: String, values: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
        Text(title, style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { values.forEach { (v, label) -> FilterChip(v == value, { onChange(v) }, { Text(label) }) } }
    }

    @Composable
    private fun InviteDialog(groups: List<JSONObject>, onClose: () -> Unit, save: suspend (JSONObject) -> Unit) {
        var uses by remember { mutableStateOf("1") }
        var days by remember { mutableStateOf("7") }
        var group by remember { mutableStateOf(MAIN) }
        var note by remember { mutableStateOf("") }
        SaveDialog("New invite link", "Make and copy", true, onClose, { save(JSONObject().put("uses", uses.toInt()).put("days", days.toInt()).put("note", note.trim()).put("group", group)) }) {
            OutlinedTextField(note, { if (it.length <= 60) note = it }, label = { Text("Who is it for? (only admins see this)") }, singleLine = true)
            Choice("How many people can use it", USES.map { "$it" to "$it" }, uses) { uses = it }
            Choice("How long it works", DAYS.map { "$it" to many(it, "day") }, days) { days = it }
            if (groups.size > 1) Choice("Their group", groups.map { it.optString("id") to it.optString("name") }, group) { group = it }
        }
    }

    @Composable
    private fun GroupDialog(id: String, now: String, hiddenNow: Set<String>, extensions: List<JSONObject>, users: List<JSONObject>, onClose: () -> Unit, save: suspend (JSONObject) -> Unit) {
        var name by remember { mutableStateOf(now) }
        var people by remember { mutableStateOf(users.filter { id.isNotEmpty() && it.optString("group") == id }.map { it.optString("id") }.toSet()) }
        var hidden by remember { mutableStateOf(hiddenNow) }
        var choosing by remember { mutableStateOf(false) }
        SaveDialog(if (id.isEmpty()) "New group" else "Change the group", "Save", name.isNotBlank(), onClose, { save(JSONObject().put("name", name.trim()).put("hidden", JSONArray(hidden)).apply { if (id != MAIN) put("people", JSONArray(people)) }) }) {
            OutlinedTextField(name, { if (it.length <= 40) name = it }, label = { Text("Name") }, singleLine = true)
            if (id == MAIN) {
                Text("Everyone who isn't in another group is in this one.", style = MaterialTheme.typography.bodySmall)
            } else {
                users.forEach { u ->
                    val uid = u.optString("id")
                    fun flip() {
                        people = if (uid in people) people - uid else people + uid
                    }
                    Row(Modifier.fillMaxWidth().clickable { flip() }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(uid in people, onCheckedChange = { flip() })
                        Text(u.text("displayName") ?: u.optString("name"))
                    }
                }
            }
            if (extensions.isNotEmpty()) {
                TextButton(onClick = { choosing = !choosing }) { Text(if (hidden.isEmpty()) "Hide extensions from them" else "Extensions hidden from them (${hidden.size})") }
            }
            if (choosing) {
                Text("They don't see these on the website or in the app's Browse. Admins always see everything.", style = MaterialTheme.typography.bodySmall)
                extensions.forEach { e ->
                    val pkg = e.optString("pkg")
                    fun flip() {
                        hidden = if (pkg in hidden) hidden - pkg else hidden + pkg
                    }
                    Row(Modifier.fillMaxWidth().clickable { flip() }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(pkg in hidden, onCheckedChange = { flip() })
                        Text(listOfNotNull(e.optString("name"), e.text("lang")?.let { if (it == "all") "Multi" else it }).joinToString(" · "))
                    }
                }
            }
        }
    }
}
