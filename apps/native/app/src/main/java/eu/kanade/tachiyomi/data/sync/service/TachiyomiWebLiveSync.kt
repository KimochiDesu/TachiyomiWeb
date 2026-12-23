package eu.kanade.tachiyomi.data.sync.service

import android.content.Context
import app.cash.sqldelight.async.coroutines.awaitAsOne
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.data.sync.SyncDataJob
import eu.kanade.tachiyomi.data.sync.SyncManager
import eu.kanade.tachiyomi.network.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import logcat.LogPriority
import okhttp3.OkHttpClient
import okhttp3.Request
import tachiyomi.core.common.util.system.logcat
import tachiyomi.data.Database
import tachiyomi.data.subscribeToOne
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.IOException
import java.util.Date
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: sync within seconds while the app is open, both ways.
 *
 * - From your server: the app keeps a live connection to it (GET /api/sync/events) and syncs as soon as the
 *   library changes there (the website, another phone, the server's own check for new chapters).
 * - To your server: changes made here (library, categories, read chapters, history) are sent a few seconds after
 *   the last one, and at most every [LOCAL_GAP] while they keep coming (reading changes the page all the time;
 *   finishing a chapter still syncs at once).
 *
 * Only while the app is on screen: Android doesn't let an app keep a connection open in the background without a
 * permanent notification. In the background the app catches up when it's opened.
 */
object TachiyomiWebLiveSync {

    /** Changes here are sent after this long without another... */
    private const val LOCAL_QUIET = 4_000L

    /** ...and at most this often. */
    private const val LOCAL_GAP = 30_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null

    @Synchronized
    fun start(context: Context) {
        if (job?.isActive == true) return
        val prefs = Injekt.get<SyncPreferences>()
        if (!prefs.isSyncEnabled() ||
            SyncManager.SyncService.fromInt(prefs.syncService.get()) != SyncManager.SyncService.SYNCYOMI
        ) {
            return
        }
        val app = context.applicationContext
        job = scope.launch {
            launch { listen(app, prefs) }
            launch { watchLocal(app, prefs) }
        }
    }

    @Synchronized
    fun stop() {
        job?.cancel()
        job = null
    }

    /** The server library's position the app last synced with: the number in its ETag ("<id>-<seq>"). */
    private fun knownSeq(prefs: SyncPreferences): Long =
        prefs.lastSyncEtag.get().trim('"').substringAfterLast('-').toLongOrNull() ?: -1L

    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            // the server sends a keep-alive every 25 s; nothing for longer means the connection is gone
            .readTimeout(70, TimeUnit.SECONDS)
            .build()
    }

    private suspend fun listen(context: Context, prefs: SyncPreferences) {
        var wait = 2_000L
        while (currentCoroutineContext().isActive) {
            val host = prefs.clientHost.get().trimEnd('/')
            val token = prefs.clientAPIKey.get()
            if (host.isBlank() || token.isBlank()) return
            val call = client.newCall(
                Request.Builder()
                    .url("$host/api/sync/events")
                    .header("X-API-Token", token)
                    .header("Accept", "text/event-stream")
                    .build(),
            )
            // leaving the app closes the connection at once
            val closing = currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
            try {
                call.await().use { response ->
                    // an older server without live updates: the app syncs as before
                    if (response.code == 404) return
                    if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
                    wait = 2_000L
                    val source = response.body.source()
                    while (currentCoroutineContext().isActive) {
                        val line = source.readUtf8Line() ?: break
                        if (!line.startsWith("data:")) continue
                        val cursor = CURSOR.find(line)?.groupValues?.get(1)?.toLongOrNull() ?: continue
                        // the first event of each connection says where the library is: newer than this app's
                        // copy (changed while the app was away or the connection was down) syncs too
                        if (cursor > knownSeq(prefs)) {
                            logcat(LogPriority.DEBUG) { "Live sync: the library changed on the server" }
                            SyncDataJob.startNow(context)
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (currentCoroutineContext().isActive) {
                    logcat(LogPriority.DEBUG) { "Live sync: connection lost (${e.message}), again in ${wait / 1000} s" }
                }
            } finally {
                closing.dispose()
            }
            delay(wait)
            wait = (wait * 2).coerceAtMost(60_000L)
        }
    }

    @OptIn(FlowPreview::class)
    private suspend fun watchLocal(context: Context, prefs: SyncPreferences) {
        val database = Injekt.get<Database>()
        // each emits when its table is written to (the numbers themselves don't matter here)
        merge(
            database.mangasQueries.changeSignal().subscribeToOne().drop(1),
            database.chaptersQueries.changeSignal().subscribeToOne().drop(1),
            database.categoriesQueries.changeSignal().subscribeToOne().drop(1),
            database.historyQueries.changeSignal().subscribeToOne().drop(1),
        )
            .debounce(LOCAL_QUIET)
            .collect {
                val last = prefs.lastSyncTimestamp.get()
                val wait = LOCAL_GAP - (System.currentTimeMillis() - last)
                if (wait > 0) delay(wait)
                if (changedSince(database, prefs.lastSyncTimestamp.get())) {
                    logcat(LogPriority.DEBUG) { "Live sync: sending this device's changes" }
                    SyncDataJob.startNow(context)
                }
            }
    }

    private suspend fun changedSince(database: Database, millis: Long): Boolean {
        val seconds = millis / 1000
        return database.mangasQueries.countChangedSince(seconds).awaitAsOne() +
            database.chaptersQueries.countChangedSince(seconds, millis).awaitAsOne() +
            database.categoriesQueries.countChangedSince(seconds).awaitAsOne() +
            database.historyQueries.countReadSince(Date(millis), Date(-millis)).awaitAsOne() > 0
    }

    private val CURSOR = Regex("\"cursor\":(\\d+)")
}
