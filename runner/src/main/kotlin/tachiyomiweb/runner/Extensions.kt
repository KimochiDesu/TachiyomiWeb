package tachiyomiweb.runner

import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import org.w3c.dom.Element
import java.io.File
import java.net.URLClassLoader
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.jar.JarFile
import javax.xml.parsers.DocumentBuilderFactory

@Serializable
data class ExtensionInfo(
    val pkg: String,
    val name: String,
    val versionName: String,
    val versionCode: Long,
    val libVersion: String,
    val lang: String,
    val nsfw: Boolean,
    val classes: List<String>,
    val jarFile: String,
    val fingerprint: String? = null,
)

class LoadedExtension(
    val info: ExtensionInfo,
    val loader: URLClassLoader,
    @Volatile var sources: List<CatalogueSource>,
)

class ExtensionError(
    message: String,
) : Exception(message)

/** Installs extension jars, verifies their signature against the repo's key, and loads their sources. */
object Extensions {
    const val LIB_MIN = 1.3
    const val LIB_MAX = 1.6
    private const val MAX_JAR_BYTES = 64L * 1024 * 1024

    private lateinit var dir: File
    private val json = Json { ignoreUnknownKeys = true }
    val loaded = ConcurrentHashMap<String, LoadedExtension>()
    val sources = ConcurrentHashMap<Long, Pair<CatalogueSource, String>>() // id -> (source, pkg)

    private val download =
        OkHttpClient
            .Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(2, TimeUnit.MINUTES)
            .build()

    fun init(dataDir: File) {
        dir = File(dataDir, "extensions").apply { mkdirs() }
        for (meta in dir.listFiles { f -> f.name.endsWith(".json") }.orEmpty()) {
            runCatching {
                val info = json.decodeFromString<ExtensionInfo>(meta.readText())
                load(info)
            }.onFailure { System.err.println("[runner] could not load ${meta.name}: ${it.message}") }
        }
        // Clean up jars of old versions that were locked when they were replaced
        val inUse = loaded.values.map { it.info.jarFile }.toSet()
        dir.listFiles { f -> f.name.endsWith(".jar") && f.name !in inUse }?.forEach { it.delete() }
    }

    @Synchronized
    fun install(
        pkg: String,
        jarUrl: String,
        fingerprint: String?,
    ): LoadedExtension {
        require(Regex("^[a-zA-Z0-9_.]+$").matches(pkg)) { "Invalid package name" }
        require(jarUrl.startsWith("https://")) { "Extension jars must be downloaded over https" }
        val tmp = File(dir, "$pkg.download")
        download.newCall(Request.Builder().url(jarUrl).build()).execute().use { res ->
            if (!res.isSuccessful) throw ExtensionError("Download failed: HTTP ${res.code}")
            val body = res.body
            if (body.contentLength() > MAX_JAR_BYTES) throw ExtensionError("Extension file is too large")
            tmp.outputStream().use { out ->
                val input = body.byteStream()
                val buf = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > MAX_JAR_BYTES) throw ExtensionError("Extension file is too large")
                    out.write(buf, 0, n)
                }
            }
        }
        try {
            val signer = verifySignature(tmp)
            if (fingerprint != null && !signer.equals(fingerprint, ignoreCase = true)) {
                throw ExtensionError("Signature mismatch: the jar is not signed with the repo's key")
            }
            val info = readManifest(tmp, pkg).copy(fingerprint = signer)
            val jar = File(dir, "${pkg}-${info.versionCode}-${System.currentTimeMillis()}.jar")
            tmp.renameTo(jar)
            val finalInfo = info.copy(jarFile = jar.name)
            uninstall(pkg, deleteMeta = false)
            val ext = load(finalInfo)
            File(dir, "$pkg.json").writeText(json.encodeToString(ExtensionInfo.serializer(), finalInfo))
            return ext
        } finally {
            tmp.delete()
        }
    }

    @Synchronized
    fun uninstall(
        pkg: String,
        deleteMeta: Boolean = true,
    ) {
        val ext = loaded.remove(pkg)
        if (ext != null) {
            sources.entries.removeIf { it.value.second == pkg }
            runCatching { ext.loader.close() }
            val jar = File(dir, ext.info.jarFile)
            if (!jar.delete()) jar.deleteOnExit()
        }
        if (deleteMeta) File(dir, "$pkg.json").delete()
    }

    /** Re-create a extension's source objects (after its settings changed). */
    fun reloadSources(pkg: String) {
        val ext = loaded[pkg] ?: return
        val fresh = instantiate(ext.info, ext.loader)
        sources.entries.removeIf { it.value.second == pkg }
        ext.sources = fresh
        fresh.forEach { sources[it.id] = it to pkg }
    }

    private fun load(info: ExtensionInfo): LoadedExtension {
        val jar = File(dir, info.jarFile)
        if (!jar.exists()) throw ExtensionError("Missing jar ${info.jarFile}")
        val loader = URLClassLoader(arrayOf(jar.toURI().toURL()), Extensions::class.java.classLoader)
        val list =
            try {
                instantiate(info, loader)
            } catch (e: Throwable) {
                loader.close()
                throw e
            }
        val ext = LoadedExtension(info, loader, list)
        loaded[info.pkg] = ext
        list.forEach { sources[it.id] = it to info.pkg }
        return ext
    }

    private fun instantiate(
        info: ExtensionInfo,
        loader: ClassLoader,
    ): List<CatalogueSource> {
        val out = mutableListOf<CatalogueSource>()
        for (className in info.classes) {
            val obj =
                try {
                    Class.forName(className, true, loader).getDeclaredConstructor().newInstance()
                } catch (e: Throwable) {
                    val cause = (e as? java.lang.reflect.InvocationTargetException)?.targetException ?: e
                    throw ExtensionError("Could not start $className: ${cause::class.java.simpleName}: ${cause.message}")
                }
            when (obj) {
                is SourceFactory -> obj.createSources().filterIsInstance<CatalogueSource>().forEach(out::add)
                is CatalogueSource -> out += obj
                is Source -> {} // non-catalogue sources are not browsable
                else -> throw ExtensionError("$className is not a source")
            }
        }
        return out
    }

    /** Every class in the jar must be signed by the same certificate; returns its SHA-256. */
    private fun verifySignature(file: File): String {
        var fingerprint: String? = null
        JarFile(file, true).use { jar ->
            val buf = ByteArray(16 * 1024)
            for (entry in jar.entries()) {
                if (entry.isDirectory || entry.name.startsWith("META-INF/")) continue
                jar.getInputStream(entry).use { while (it.read(buf) >= 0) Unit } // reading verifies the digest
                if (!entry.name.endsWith(".class") && entry.name != "AndroidManifest.xml") continue
                val cert =
                    entry.codeSigners
                        ?.firstOrNull()
                        ?.signerCertPath
                        ?.certificates
                        ?.firstOrNull() as? X509Certificate
                        ?: throw ExtensionError("Unsigned file in extension: ${entry.name}")
                val fp = MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }
                if (fingerprint == null) {
                    fingerprint = fp
                } else if (fingerprint != fp) {
                    throw ExtensionError("Extension contains files signed by different keys")
                }
            }
        }
        return fingerprint ?: throw ExtensionError("Extension is not signed")
    }

    private fun readManifest(
        file: File,
        expectedPkg: String,
    ): ExtensionInfo {
        val ns = "http://schemas.android.com/apk/res/android"
        val doc =
            JarFile(file).use { jar ->
                val entry = jar.getJarEntry("AndroidManifest.xml") ?: throw ExtensionError("No AndroidManifest.xml in extension")
                val factory =
                    DocumentBuilderFactory.newInstance().apply {
                        isNamespaceAware = true
                        setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
                        isExpandEntityReferences = false
                    }
                jar.getInputStream(entry).use { factory.newDocumentBuilder().parse(it) }
            }
        val manifest = doc.documentElement
        val pkg = manifest.getAttribute("package")
        if (pkg != expectedPkg) throw ExtensionError("Package mismatch ($pkg)")
        val features = manifest.getElementsByTagName("uses-feature")
        val isExtension = (0 until features.length).any { (features.item(it) as Element).getAttributeNS(ns, "name") == "tachiyomi.extension" }
        if (!isExtension) throw ExtensionError("Not a Tachiyomi extension")

        val meta = mutableMapOf<String, String>()
        val app = manifest.getElementsByTagName("application").item(0) as? Element
        val label = app?.getAttributeNS(ns, "label").orEmpty()
        val metaNodes = app?.getElementsByTagName("meta-data")
        if (metaNodes != null) {
            for (i in 0 until metaNodes.length) {
                val m = metaNodes.item(i) as Element
                meta[m.getAttributeNS(ns, "name")] = m.getAttributeNS(ns, "value")
            }
        }
        val versionName = manifest.getAttributeNS(ns, "versionName")
        val versionCode = manifest.getAttributeNS(ns, "versionCode").toLongOrNull() ?: 0
        val lib = versionName.substringBeforeLast('.')
        val libNum = lib.toDoubleOrNull() ?: 0.0
        if (libNum < LIB_MIN || libNum > LIB_MAX) throw ExtensionError("Unsupported extension library version $lib (supported $LIB_MIN to $LIB_MAX)")
        val classes =
            (meta["tachiyomi.extension.class"] ?: throw ExtensionError("Extension has no source class"))
                .split(';')
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .map { if (it.startsWith(".")) pkg + it else it }
        val name = (meta["tachiyomix.name"] ?: label).removePrefix("Tachiyomi: ")
        return ExtensionInfo(
            pkg = pkg,
            name = name,
            versionName = versionName,
            versionCode = versionCode,
            libVersion = lib,
            lang = pkg.split('.').getOrElse(4) { "all" },
            nsfw = meta["tachiyomi.extension.nsfw"] == "1",
            classes = classes,
            jarFile = file.name,
        )
    }
}
