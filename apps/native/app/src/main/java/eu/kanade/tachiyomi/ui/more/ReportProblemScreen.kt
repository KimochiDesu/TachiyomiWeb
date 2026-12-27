package eu.kanade.tachiyomi.ui.more

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.extension.ExtensionManager
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.ui.anime.OwnKeyboardRoom
import eu.kanade.tachiyomi.util.CrashLogUtil
import eu.kanade.tachiyomi.util.storage.getUriCompat
import eu.kanade.tachiyomi.util.system.createFileInCacheDir
import eu.kanade.tachiyomi.util.system.toShareIntent
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import tachiyomi.presentation.core.components.material.Scaffold
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.Date

/**
 * Tachiyomi Web: what went wrong, in the person's words, with a debug report from this phone. It goes to the admins of
 * the server the phone is signed in to (server/problems.mjs), or through the phone's share menu as a file.
 */
class ReportProblemScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var text by rememberSaveable { mutableStateOf("") }
        var report by remember { mutableStateOf<String?>(null) }
        var shown by rememberSaveable { mutableStateOf(false) }
        var busy by remember { mutableStateOf(false) }
        OwnKeyboardRoom()
        LaunchedEffect(Unit) {
            report = withContext(Dispatchers.IO) {
                runCatching { DebugReport.make(context) }.getOrElse { "The report couldn't be put together: ${it.message}" }
            }
        }
        Scaffold(
            topBar = { AppBar(title = "Report a problem", navigateUp = navigator::pop, scrollBehavior = it) },
        ) { padding ->
            Column(
                Modifier.padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedTextField(
                    text,
                    { if (it.length <= 4000) text = it },
                    label = { Text("What went wrong?") },
                    placeholder = { Text("What you did, what happened, and what you expected. Name the series or source if it's about one.") },
                    minLines = 5,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    "A debug report goes with it: versions, extensions and the app's latest log, which can name series you opened. " +
                        "Passwords, keys and email addresses are taken out.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (AnimeSync.enabled) {
                    Button(
                        enabled = !busy && text.isNotBlank() && report != null,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            busy = true
                            scope.launch {
                                runCatching { DebugReport.send(text, report.orEmpty()) }
                                    .onSuccess {
                                        context.toast("Sent. Thank you!")
                                        navigator.pop()
                                    }
                                    .onFailure { context.toast("${it.message}. You can share it as a file instead.") }
                                busy = false
                            }
                        },
                    ) { Text(if (busy) "Sending…" else "Send to your server's admins") }
                }
                OutlinedButton(
                    enabled = report != null,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        scope.launch {
                            runCatching { context.startActivity(DebugReport.share(context, text, report.orEmpty())) }
                                .onFailure { context.toast("Couldn't make the file: ${it.message}") }
                        }
                    },
                ) { Text("Share as a file") }
                Text(
                    if (shown) "Hide the report" else "See what's in the report",
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.fillMaxWidth().clickable { shown = !shown }.padding(vertical = 12.dp),
                )
                if (shown) {
                    SelectionContainer(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                        // the end is the newest, and a Text can't hold a whole log
                        val r = report ?: "Putting it together…"
                        Text(
                            if (r.length > 24_000) r.take(8_000) + "\n\n[…]\n\n" + r.takeLast(16_000) else r,
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                        )
                    }
                }
            }
        }
    }
}

internal object DebugReport {
    private const val MAX_LOG = 300_000

    private val REMOVE = listOf(
        Regex("\\b(Bearer|Basic)\\s+[\\w.~+/=-]{8,}", RegexOption.IGNORE_CASE) to "$1 [removed]",
        Regex("((?:x-api-token|set-cookie|cookie|authorization)[\"']?\\s*[:=]\\s*)[^\\r\\n]+", RegexOption.IGNORE_CASE) to "$1[removed]",
        Regex(
            "((?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|session(?:id)?|signature|sig|auth)[\"']?\\s*[:=]\\s*[\"']?)[^\\s\"'&,;}<>]+",
            RegexOption.IGNORE_CASE,
        ) to "$1[removed]",
        Regex("//[^\\s/@:]+:[^\\s/@]+@") to "//[removed]@",
        Regex("[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+") to "[email]",
        Regex("(?<!\\w/)\\b\\d{1,3}(\\.\\d{1,3}){3}\\b") to "[ip]",
    )

    /** Takes out what gives access to something, or says who or where someone is (the server does it again). */
    fun redact(s: String): String {
        val host = Injekt.get<SyncPreferences>().clientHost.get().substringAfter("://").substringBefore('/').substringBefore(':')
        val hidden = if (host.length > 3) s.replace(host, "[server]") else s
        return REMOVE.fold(hidden) { text, (what, with) -> what.replace(text, with) }
    }

    fun make(context: Context): String {
        val sync = Injekt.get<SyncPreferences>()
        val extensions = Injekt.get<ExtensionManager>().installedExtensionsFlow.value
            .sortedBy { it.name }
            .joinToString("\n") { "- ${it.name} ${it.versionName}${if (it.isObsolete) " (obsolete)" else ""}${if (it.hasUpdate) " (update available)" else ""}" }
        // only this app's own lines: Android doesn't let an app read the others'. A crash before this start is in it too.
        val log = ProcessBuilder("logcat", "-d", "-v", "time", "-t", "3000", "*:I").redirectErrorStream(true).start()
            .inputStream.bufferedReader().use { it.readText() }.takeLast(MAX_LOG)
        return redact(
            listOf(
                "== Android app ==",
                CrashLogUtil(context).getDebugInfo(),
                "Signed in to a server: ${if (AnimeSync.enabled) "yes" else "no"}",
                "Last sync: ${sync.lastSyncTimestamp.get().takeIf { it > 0 }?.let { Date(it) } ?: "never"}",
                "Last sync error: ${sync.lastSyncError.get().ifBlank { "none" }}",
                "",
                "== Extensions ==",
                extensions.ifBlank { "none" },
                "",
                "== The app's log ==",
                log,
            ).joinToString("\n"),
        )
    }

    suspend fun send(text: String, report: String) = withContext(Dispatchers.IO) {
        val body = JSONObject().put("app", "android").put("text", text).put("report", report)
        val request = AnimeSync.signedRequest("/__problem").post(body.toString().toRequestBody("application/json".toMediaType())).build()
        Injekt.get<NetworkHelper>().client.newCall(request).execute().use { r ->
            val said = runCatching { JSONObject(r.body.string()).optString("error") }.getOrDefault("")
            if (!r.isSuccessful) error(said.ifBlank { if (r.code == 404 || r.code == 401) "Your server needs an update to take reports" else "The server answered ${r.code}" })
        }
    }

    suspend fun share(context: Context, text: String, report: String): Intent = withContext(Dispatchers.IO) {
        val file = context.createFileInCacheDir("tachiyomi-web-report.txt")
        file.writeText("== What happened ==\n${text.ifBlank { "(nothing written)" }}\n\n$report\n")
        file.getUriCompat(context).toShareIntent(context, "text/plain")
    }
}
