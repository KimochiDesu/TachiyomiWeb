package eu.kanade.tachiyomi.data.sync.service

import eu.kanade.domain.base.BasePreferences
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.tachiyomi.extension.ExtensionManager
import eu.kanade.tachiyomi.extension.model.InstallStep
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import mihon.domain.extension.interactor.AddExtensionStore
import mihon.domain.extension.interactor.GetExtensionStores
import okhttp3.OkHttpClient
import okhttp3.Request
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: the extensions installed on your Tachiyomi Web server (GET /api/sync/extensions), and
 * installing the ones this app doesn't have: it adds the repositories they came from and installs them inside
 * the app (the private installer), all in one go with no prompt for each.
 */
object TachiyomiWebExtensions {

    @Serializable
    data class ServerExtension(
        val pkg: String,
        val name: String,
        val versionName: String = "",
        val versionCode: Long = 0,
        val lang: String = "",
        val nsfw: Boolean = false,
        val repoUrl: String? = null,
    )

    /**
     * What the server has, which of those aren't in this app, and which this app has in an older version than
     * the server (an update to offer).
     */
    data class Status(
        val server: List<ServerExtension>,
        val missing: List<ServerExtension>,
        val updates: List<ServerExtension> = emptyList(),
    ) {
        /** Everything to install: the missing ones and the updates. */
        val todo get() = missing + updates
    }

    /** An install in progress, or how the last one went. */
    data class Progress(
        val running: Boolean = false,
        val done: Int = 0,
        val total: Int = 0,
        val current: String = "",
        val installed: Int = 0,
        val failed: List<String> = emptyList(),
        val error: String? = null,
    )

    private val _progress = MutableStateFlow(Progress())
    val progress: StateFlow<Progress> = _progress.asStateFlow()

    /** Bumped after an install, so screens showing the status load it again. */
    private val _changes = MutableStateFlow(0)
    val changes: StateFlow<Int> = _changes.asStateFlow()

    /** The packages installed in this app, so screens re-check when one is added or removed. */
    val installedPackages: Flow<Set<String>> by lazy {
        Injekt.get<ExtensionManager>().installedExtensionsFlow
            .map { list -> list.map { it.pkgName }.toSet() }
            .distinctUntilChanged()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true }
    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    suspend fun list(): List<ServerExtension> = withContext(Dispatchers.IO) {
        val prefs = Injekt.get<SyncPreferences>()
        val token = prefs.clientAPIKey.get()
        if (token.isBlank()) return@withContext emptyList()
        val request = Request.Builder()
            .url("${TachiyomiWebSignIn.normalizeHost(prefs.clientHost.get())}/api/sync/extensions")
            .header("X-API-Token", token)
            .build()
        client.newCall(request).execute().use { response ->
            val text = response.body.string()
            if (!response.isSuccessful) {
                val error = runCatching {
                    json.parseToJsonElement(text).jsonObject["error"]?.let { json.decodeFromJsonElement<String>(it) }
                }.getOrNull()
                throw Exception(error ?: "The server answered HTTP ${response.code}")
            }
            json.parseToJsonElement(text).jsonObject["extensions"]
                ?.let { json.decodeFromJsonElement<List<ServerExtension>>(it) }
                ?: emptyList()
        }
    }

    suspend fun status(): Status {
        val server = list()
        val manager = Injekt.get<ExtensionManager>()
        val installed = manager.installedExtensionsFlow.first().associate { it.pkgName to it.versionCode }
        val here = installed.keys + manager.untrustedExtensionsFlow.first().map { it.pkgName }
        return Status(
            server = server,
            missing = server.filter { it.pkg !in here },
            updates = server.filter { ext -> installed[ext.pkg]?.let { it < ext.versionCode } == true },
        )
    }

    /**
     * Installs the server's extensions this app doesn't have, and updates the ones it has in an older version,
     * in the background; [progress] follows it.
     */
    fun installMissing() {
        if (_progress.value.running) return
        _progress.value = Progress(running = true, current = "Checking your server…")
        scope.launch {
            try {
                val missing = status().todo
                _progress.update { it.copy(total = missing.size) }
                if (missing.isEmpty()) {
                    _progress.update { it.copy(running = false, current = "") }
                    return@launch
                }
                // install inside the app: no Android prompt for each extension
                Injekt.get<BasePreferences>().extensionInstaller.set(BasePreferences.ExtensionInstaller.PRIVATE)

                // the repositories they came from, so the app can find (and later update) them
                _progress.update { it.copy(current = "Adding your server's extension repositories…") }
                val known = Injekt.get<GetExtensionStores>().get().map { it.indexUrl.trimEnd('/') }.toSet()
                val addStore = Injekt.get<AddExtensionStore>()
                missing.mapNotNull { it.repoUrl }.distinct()
                    .filter { it.trimEnd('/') !in known }
                    .forEach { addStore(it) }

                val manager = Injekt.get<ExtensionManager>()
                manager.findAvailableExtensions()
                // the available list is derived in the background: wait for it to show the refreshed stores
                val wanted = missing.map { it.pkg }.toSet()
                val available = (
                    withTimeoutOrNull(10_000L) {
                        manager.availableExtensionsFlow.first { list -> list.any { it.pkgName in wanted } }
                    } ?: manager.availableExtensionsFlow.first()
                    ).associateBy { it.pkgName }

                val failed = mutableListOf<String>()
                var installed = 0
                missing.forEachIndexed { i, ext ->
                    _progress.update { it.copy(done = i, current = ext.name) }
                    val candidate = available[ext.pkg]
                    if (candidate == null) {
                        failed += if (ext.repoUrl == null) {
                            "${ext.name} (open the website's Extensions page once, so the server knows its repository)"
                        } else {
                            "${ext.name} (not in its repository any more)"
                        }
                        return@forEachIndexed
                    }
                    val ok = withTimeoutOrNull(3 * 60_000L) {
                        manager.installExtension(candidate).first { it.isCompleted() } == InstallStep.Installed
                    } == true
                    if (ok) installed++ else failed += "${ext.name} (download or install failed)"
                }
                _progress.value = Progress(
                    running = false,
                    done = missing.size,
                    total = missing.size,
                    installed = installed,
                    failed = failed,
                )
            } catch (e: Exception) {
                _progress.update { it.copy(running = false, current = "", error = e.message ?: "Couldn't install them") }
            } finally {
                _changes.update { it + 1 }
            }
        }
    }
}
