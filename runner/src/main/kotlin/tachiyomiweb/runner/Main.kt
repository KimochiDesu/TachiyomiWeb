package tachiyomiweb.runner

import android.app.Application
import androidx.preference.Preference
import androidx.preference.PreferenceScreen
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import eu.kanade.tachiyomi.network.JavaScriptEngine
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.ConfigurableSource
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.addSingleton
import uy.kohesive.injekt.api.addSingletonFactory
import uy.kohesive.injekt.api.get
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.io.File
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.util.Base64
import java.util.concurrent.Executors

internal val json =
    Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }

internal lateinit var app: RunnerApp
private val token: String? = System.getenv("RUNNER_TOKEN")?.takeIf { it.isNotBlank() }

fun main(args: Array<String>) {
    // The android stubs on the classpath make kotlinx-coroutines think it's on Android: its fast loader then only tries
    // Android's main dispatcher, which needs a real main looper. The plain service loader finds the runner's own
    // (MainDispatcher.kt). Must be set before Dispatchers.Main is first used.
    System.setProperty("kotlinx.coroutines.fast.service.loader", "false")
    val dataDir = File(System.getenv("RUNNER_DATA") ?: args.getOrNull(0) ?: "runner-data").absoluteFile.apply { mkdirs() }
    val host = System.getenv("RUNNER_HOST") ?: "127.0.0.1"
    val port = System.getenv("RUNNER_PORT")?.toIntOrNull() ?: 4590
    System.setProperty("java.awt.headless", "true")

    app = RunnerApp(dataDir)
    val extensionJson =
        Json {
            ignoreUnknownKeys = true
            explicitNulls = false
        }
    Injekt.addSingleton<Application>(app)
    Injekt.addSingletonFactory { NetworkHelper(app) }
    Injekt.addSingletonFactory { extensionJson }
    Injekt.addSingletonFactory { JavaScriptEngine(app) }
    // Android's main thread: extensions post work to it (Handler(Looper.getMainLooper()), Dispatchers.Main)
    val mainReady = java.util.concurrent.CountDownLatch(1)
    kotlin.concurrent.thread(isDaemon = true, name = "android-main") {
        android.os.Looper.prepareMainLooper()
        mainReady.countDown()
        android.os.Looper.loop()
    }
    mainReady.await()

    Extensions.init(dataDir)

    val server = HttpServer.create(InetSocketAddress(host, port), 64)
    server.executor = Executors.newFixedThreadPool(32)
    server.createContext("/") { ex ->
        try {
            if (token != null && ex.requestHeaders.getFirst("x-runner-token") != token) {
                return@createContext send(ex, 401, JsonObject(mapOf("error" to JsonPrimitive("Bad runner token"))))
            }
            route(ex)
        } catch (e: Throwable) {
            val cause = (e as? java.lang.reflect.InvocationTargetException)?.targetException ?: e
            val msg = cause.message ?: cause::class.java.simpleName
            if (cause !is ExtensionError && cause !is IllegalArgumentException) System.err.println("[runner] ${ex.requestURI.path}: ${cause::class.java.name}: $msg")
            if (System.getenv("RUNNER_DEBUG") == "1") cause.printStackTrace()
            runCatching { send(ex, if (cause is NoSuchElementException) 404 else 500, JsonObject(mapOf("error" to JsonPrimitive(msg)))) }
        } finally {
            ex.close()
        }
    }
    server.start()
    if (System.getenv("RUNNER_WATCH_STDIN") == "1") {
        // started by the Node server: stop when it goes away, even if it crashed
        kotlin.concurrent.thread(isDaemon = true, name = "parent-watch") {
            runCatching { while (System.`in`.read() != -1) Unit }
            kotlin.system.exitProcess(0)
        }
    }
    println("RUNNER_READY http://$host:$port (${Extensions.loaded.size} extensions, ${Extensions.sources.size} sources, ${Extensions.animeSources.size} anime sources)")
}

// ---------- routing ----------

private fun route(ex: HttpExchange) {
    val path = ex.requestURI.rawPath.trimEnd('/')
    val query = parseQuery(ex.requestURI.rawQuery)
    val method = ex.requestMethod
    val parts = path.split('/').filter { it.isNotEmpty() }

    when {
        path == "/health" -> send(ex, 200, obj("ok" to JsonPrimitive(true), "extensions" to JsonPrimitive(Extensions.loaded.size)))

        path == "/extensions" && method == "GET" ->
            send(ex, 200, JsonArray(Extensions.loaded.values.sortedBy { it.info.name }.map { extensionJson(it) }))

        path == "/extensions/install" && method == "POST" -> {
            val b = body(ex)
            val ext =
                when (val apk = (b["apkUrl"] as? JsonPrimitive)?.content) {
                    // APK-only extensions (every Aniyomi anime extension, some manga repos): converted to a jar here
                    null -> Extensions.install(b["pkg"]!!.jsonPrimitive.content, b["jarUrl"]!!.jsonPrimitive.content, (b["fingerprint"] as? JsonPrimitive)?.content)
                    else -> Extensions.installApk(b["pkg"]!!.jsonPrimitive.content, apk, (b["fingerprint"] as? JsonPrimitive)?.content)
                }
            send(ex, 200, extensionJson(ext))
        }

        path == "/extensions/uninstall" && method == "POST" -> {
            Extensions.uninstall(body(ex)["pkg"]!!.jsonPrimitive.content)
            send(ex, 200, obj("ok" to JsonPrimitive(true)))
        }

        path == "/sources" && method == "GET" ->
            send(ex, 200, JsonArray(Extensions.sources.values.map { (s, pkg) -> sourceJson(s, pkg) }))

        parts.size == 3 && parts[0] == "sources" -> sourceRoute(ex, parts[1].toLong(), parts[2], method, query)

        path == "/anime-sources" && method == "GET" -> send(ex, 200, AnimeRoutes.sourceList())

        parts.size == 3 && parts[0] == "anime" -> AnimeRoutes.route(ex, parts[1].toLong(), parts[2], method, query)

        else -> send(ex, 404, obj("error" to JsonPrimitive("Not found")))
    }
}

private fun sourceRoute(
    ex: HttpExchange,
    id: Long,
    action: String,
    method: String,
    query: Map<String, String>,
) {
    // a cover still loads when its source isn't installed here (an entry added in the app, say): plainly, as a browser would
    if (action == "cover") return sendCover(ex, Extensions.sources[id]?.first, query)
    val (source, pkg) = Extensions.sources[id] ?: throw NoSuchElementException("Source $id is not installed")
    when (action) {
        "popular" -> {
            val page = query["page"]?.toIntOrNull() ?: 1
            val r = runBlocking(Dispatchers.IO) { source.getPopularManga(page) }
            r.mangas.forEach { remember(id, "m", it.url, runCatching { it.memo }.getOrNull()) }
            send(ex, 200, json.encodeToJsonElement(MangasPageDto.serializer(), MangasPageDto(r.mangas.map { it.toDto() }, r.hasNextPage)))
        }
        "latest" -> {
            val page = query["page"]?.toIntOrNull() ?: 1
            val r = runBlocking(Dispatchers.IO) { source.getLatestUpdates(page) }
            r.mangas.forEach { remember(id, "m", it.url, runCatching { it.memo }.getOrNull()) }
            send(ex, 200, json.encodeToJsonElement(MangasPageDto.serializer(), MangasPageDto(r.mangas.map { it.toDto() }, r.hasNextPage)))
        }
        "search" -> {
            val b = body(ex)
            val page = b["page"]?.jsonPrimitive?.intOrNull ?: 1
            val q = (b["query"] as? JsonPrimitive)?.content.orEmpty()
            val filters = source.getFilterList()
            (b["filters"] as? JsonArray)?.let { filters.applyChanges(it) }
            val r = runBlocking(Dispatchers.IO) { source.getSearchManga(page, q, filters) }
            r.mangas.forEach { remember(id, "m", it.url, runCatching { it.memo }.getOrNull()) }
            send(ex, 200, json.encodeToJsonElement(MangasPageDto.serializer(), MangasPageDto(r.mangas.map { it.toDto() }, r.hasNextPage)))
        }
        "filters" -> send(ex, 200, source.getFilterList().toJson())
        "manga" -> {
            val b = body(ex)
            val given = json.decodeFromJsonElement(MangaDto.serializer(), b["manga"]!!)
            val manga = if (given.memo == null) given.copy(memo = memos["$id|m|${given.url}"]) else given
            val details = b["details"]?.jsonPrimitive?.booleanOrNull ?: true
            val chapters = b["chapters"]?.jsonPrimitive?.booleanOrNull ?: true
            val sManga = manga.toSManga()
            val update = runBlocking(Dispatchers.IO) { source.getMangaUpdate(sManga, emptyList(), details, chapters) }
            val m = update.manga
            if (runCatching { m.url }.getOrNull().isNullOrEmpty()) m.url = manga.url
            if (runCatching { m.title }.getOrNull().isNullOrEmpty()) m.title = manga.title
            remember(id, "m", m.url, runCatching { m.memo }.getOrNull())
            update.chapters.forEach { remember(id, "c", it.url, runCatching { it.memo }.getOrNull()) }
            val web = (source as? HttpSource)?.let { runCatching { it.getMangaUrl(m) }.getOrNull() }
            send(
                ex,
                200,
                obj(
                    "manga" to json.encodeToJsonElement(MangaDto.serializer(), m.toDto().copy(initialized = true)),
                    "chapters" to JsonArray(update.chapters.map { json.encodeToJsonElement(ChapterDto.serializer(), it.toDto()) }),
                    "webUrl" to (web?.let { JsonPrimitive(it) } ?: JsonNull),
                ),
            )
        }
        "pages" -> {
            val givenCh = json.decodeFromJsonElement(ChapterDto.serializer(), body(ex)["chapter"]!!)
            val ch = if (givenCh.memo == null) givenCh.copy(memo = memos["$id|c|${givenCh.url}"]) else givenCh
            val pages = runBlocking(Dispatchers.IO) { source.getPageList(ch.toSChapter()) }
            send(ex, 200, JsonArray(pages.map { json.encodeToJsonElement(PageDto.serializer(), it.toDto()) }))
        }
        "image" -> {
            val http = source as? HttpSource ?: throw IllegalArgumentException("Source has no images")
            val d = String(Base64.getUrlDecoder().decode(query["d"] ?: throw IllegalArgumentException("Missing page")))
            val page = json.decodeFromString(PageDto.serializer(), d).toPage()
            runBlocking(Dispatchers.IO) {
                if (page.imageUrl.isNullOrEmpty()) page.imageUrl = http.getImageUrl(page)
                http.getImage(page).use { res ->
                    // small=1: data saver
                    if (query["small"] != "1" || !res.isSuccessful) return@use stream(ex, res)
                    val original = res.body.bytes()
                    val small = Thumbnails.page(original)
                    sendBytes(ex, if (small != null) "image/jpeg" else res.header("Content-Type") ?: "application/octet-stream", small ?: original)
                }
            }
        }
        "preferences" -> {
            val cs = source as? ConfigurableSource ?: return send(ex, 200, JsonArray(emptyList()))
            if (method == "POST") {
                val b = body(ex)
                val result = PrefChanges.apply(buildScreen(cs), PrefChanges.position(b), b["value"]!!) { buildScreen(cs) }
                Extensions.reloadSources(pkg)
                val fresh = Extensions.sources[id]?.first as? ConfigurableSource ?: cs
                return send(ex, 200, PrefChanges.answer(b, buildScreen(fresh), result))
            }
            send(ex, 200, JsonArray(buildScreen(cs).map { it.toJson() }))
        }
        else -> send(ex, 404, obj("error" to JsonPrimitive("Unknown action $action")))
    }
}

/** Extensions may keep private state in SManga/SChapter.memo; the web app doesn't store it, so the runner does. */
private val memos =
    object : LinkedHashMap<String, JsonObject>(1024, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, JsonObject>?) = size > 50_000
    }.let { java.util.Collections.synchronizedMap(it) }

private fun remember(
    sourceId: Long,
    kind: String,
    url: String,
    memo: JsonObject?,
) {
    if (!memo.isNullOrEmpty()) memos["$sourceId|$kind|$url"] = memo
}

private fun buildScreen(source: ConfigurableSource): List<Preference> {
    val screen = PreferenceScreen(app)
    screen.sharedPreferences = source.getSourcePreferences()
    source.setupPreferenceScreen(screen)
    return screen.preferences
}

// ---------- json helpers ----------

internal fun obj(vararg pairs: Pair<String, JsonElement>) = JsonObject(mapOf(*pairs))

private fun sourceJson(
    s: CatalogueSource,
    pkg: String,
): JsonObject =
    obj(
        "id" to JsonPrimitive(s.id.toString()),
        "name" to JsonPrimitive(s.name),
        "lang" to JsonPrimitive(s.lang),
        "supportsLatest" to JsonPrimitive(s.supportsLatest),
        "configurable" to JsonPrimitive(s is ConfigurableSource),
        "baseUrl" to ((s as? HttpSource)?.let { runCatching { JsonPrimitive(it.baseUrl) }.getOrNull() } ?: JsonNull),
        "pkg" to JsonPrimitive(pkg),
    )

private fun extensionJson(e: LoadedExtension): JsonObject {
    val base = json.encodeToJsonElement(ExtensionInfo.serializer(), e.info).jsonObject
    val list = e.sources.map { sourceJson(it, e.info.pkg) } + e.animeSources.map { AnimeRoutes.sourceJson(it, e.info.pkg) }
    return JsonObject(base + ("sources" to JsonArray(list)))
}

internal fun body(ex: HttpExchange): JsonObject {
    val text = ex.requestBody.readNBytes(4 * 1024 * 1024).toString(Charsets.UTF_8)
    return if (text.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(text).jsonObject
}

internal fun parseQuery(raw: String?): Map<String, String> =
    raw
        ?.split('&')
        ?.filter { it.isNotEmpty() }
        ?.associate {
            val i = it.indexOf('=')
            if (i < 0) URLDecoder.decode(it, Charsets.UTF_8) to "" else URLDecoder.decode(it.substring(0, i), Charsets.UTF_8) to URLDecoder.decode(it.substring(i + 1), Charsets.UTF_8)
        }.orEmpty()

internal fun send(
    ex: HttpExchange,
    status: Int,
    body: JsonElement,
) {
    val bytes = body.toString().toByteArray()
    ex.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
    ex.sendResponseHeaders(status, bytes.size.toLong())
    ex.responseBody.use { it.write(bytes) }
}

private val plainClient by lazy { Injekt.get<NetworkHelper>().client }
private const val BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

private fun sendCover(
    ex: HttpExchange,
    source: CatalogueSource?,
    query: Map<String, String>,
) {
    val raw = query["url"] ?: throw IllegalArgumentException("Missing url")
    val http = source as? HttpSource
    // some sources give covers without their site ("/images/covers/…" or "//cdn…/a.jpg")
    val url =
        when {
            raw.startsWith("http://") || raw.startsWith("https://") -> raw
            raw.startsWith("//") -> "https:$raw"
            raw.startsWith("/") && http != null -> http.baseUrl.trimEnd('/') + raw
            else -> throw IllegalArgumentException("Bad cover url")
        }
    val req =
        if (http != null) {
            GET(url, http.headers)
        } else {
            val origin = url.toHttpUrl().let { "${it.scheme}://${it.host}/" }
            GET(url, okhttp3.Headers.headersOf("User-Agent", BROWSER_UA, "Referer", origin))
        }
    (http?.client ?: plainClient).newCall(req).execute().use { res ->
        // full=1: the original (the full-size cover view); otherwise shrunk to card size when it's big
        if (query["full"] == "1" || !res.isSuccessful) return@use stream(ex, res)
        val original = res.body.bytes()
        val small = Thumbnails.shrink(original)
        if (small != null) {
            sendBytes(ex, "image/jpeg", small)
        } else {
            sendBytes(ex, res.header("Content-Type") ?: "application/octet-stream", original)
        }
    }
}

internal fun sendBytes(
    ex: HttpExchange,
    type: String,
    bytes: ByteArray,
) {
    ex.responseHeaders.set("Content-Type", type)
    ex.sendResponseHeaders(200, bytes.size.toLong())
    ex.responseBody.use { it.write(bytes) }
}

private fun stream(
    ex: HttpExchange,
    res: okhttp3.Response,
) {
    val type = res.header("Content-Type") ?: "application/octet-stream"
    ex.responseHeaders.set("Content-Type", type)
    if (!res.isSuccessful) {
        val msg = "Image request failed: HTTP ${res.code}".toByteArray()
        ex.sendResponseHeaders(502, msg.size.toLong())
        ex.responseBody.use { it.write(msg) }
        return
    }
    val len = res.body.contentLength()
    ex.sendResponseHeaders(200, if (len > 0) len else 0)
    ex.responseBody.use { out -> res.body.byteStream().use { it.copyTo(out) } }
}

@Suppress("unused")
private fun JsonElement.bool() = (this as? JsonPrimitive)?.boolean
