package tachiyomiweb.runner

import com.android.apksig.ApkVerifier
import com.googlecode.d2j.dex.Dex2jar
import com.googlecode.dex2jar.tools.BaksmaliBaseDexExceptionHandler
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.AnimeSourceFactory
import eu.kanade.tachiyomi.source.CatalogueSource
import net.dongliu.apk.parser.ApkFile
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
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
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
    /** "manga" (Tachiyomi/Mihon) or "anime" (Aniyomi) */
    val kind: String = "manga",
)

class LoadedExtension(
    val info: ExtensionInfo,
    val loader: URLClassLoader,
    @Volatile var sources: List<CatalogueSource>,
    @Volatile var animeSources: List<AnimeCatalogueSource> = emptyList(),
)

class ExtensionError(
    message: String,
) : Exception(message)

/** Installs extension jars, verifies their signature against the repo's key, and loads their sources. */
object Extensions {
    const val LIB_MIN = 1.3
    const val LIB_MAX = 1.6

    /** Aniyomi extension library versions its app loads */
    val ANIME_LIBS = listOf(14.0, 16.0, 17.0)
    private const val MAX_JAR_BYTES = 64L * 1024 * 1024

    private lateinit var dir: File
    private val json = Json { ignoreUnknownKeys = true }
    val loaded = ConcurrentHashMap<String, LoadedExtension>()
    val sources = ConcurrentHashMap<Long, Pair<CatalogueSource, String>>() // id -> (source, pkg)
    val animeSources = ConcurrentHashMap<Long, Pair<AnimeCatalogueSource, String>>()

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
        downloadTo(jarUrl, tmp)
        try {
            val signer = verifySignature(tmp)
            if (fingerprint != null && !signer.equals(fingerprint, ignoreCase = true)) {
                throw ExtensionError("Signature mismatch: the jar is not signed with the repo's key")
            }
            val info = readManifest(tmp, pkg).copy(fingerprint = signer)
            val jar = File(dir, "${pkg}-${info.versionCode}-${System.currentTimeMillis()}.jar")
            tmp.renameTo(jar)
            return activate(info.copy(jarFile = jar.name))
        } finally {
            tmp.delete()
        }
    }

    /**
     * Installs an extension published only as an APK (all Aniyomi anime extensions): checks its APK signature,
     * reads its manifest, and turns its dex code into a jar (with its assets, which some read as resources).
     */
    @Synchronized
    fun installApk(
        pkg: String,
        apkUrl: String,
        fingerprint: String?,
    ): LoadedExtension {
        require(Regex("^[a-zA-Z0-9_.]+$").matches(pkg)) { "Invalid package name" }
        require(apkUrl.startsWith("https://")) { "Extensions must be downloaded over https" }
        val tmp = File(dir, "$pkg.apk.download")
        val converted = File(dir, "$pkg.dex2jar.tmp")
        downloadTo(apkUrl, tmp)
        try {
            val result = runCatching { ApkVerifier.Builder(tmp).build().verify() }.getOrElse { throw ExtensionError("Could not check the extension's signature: ${it.message}") }
            if (!result.isVerified) throw ExtensionError("The extension's signature is not valid" + (result.errors.firstOrNull()?.let { ": $it" } ?: ""))
            val cert = result.signerCertificates.firstOrNull() ?: throw ExtensionError("Extension is not signed")
            val signer = MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }
            if (fingerprint != null && !signer.equals(fingerprint, ignoreCase = true)) {
                throw ExtensionError("Signature mismatch: the APK is not signed with the repo's key")
            }
            val manifest = ApkFile(tmp).use { it.manifestXml }
            val info = parseManifest(manifest.byteInputStream(), pkg).copy(fingerprint = signer)
            val handler = BaksmaliBaseDexExceptionHandler()
            Dex2jar
                .from(tmp)
                .withExceptionHandler(handler)
                .reUseReg(false)
                .topoLogicalSort()
                .skipDebug(true)
                .optimizeSynchronized(false)
                .printIR(false)
                .noCode(false)
                .skipExceptions(false)
                .dontSanitizeNames(true)
                .to(converted.toPath())
            if (!converted.exists() || converted.length() == 0L) throw ExtensionError("Could not convert the extension's code")
            val jar = File(dir, "${pkg}-${info.versionCode}-${System.currentTimeMillis()}.jar")
            ZipOutputStream(jar.outputStream()).use { out ->
                val seen = HashSet<String>()
                ZipFile(converted).use { z ->
                    val entries = z.entries().toList().filter { !it.isDirectory }
                    val classes = entries.filter { it.name.endsWith(".class") }.associate { it.name.removeSuffix(".class") to z.getInputStream(it).use { s -> s.readBytes() } }
                    val framed = Frames.compute(classes)
                    for (e in entries) {
                        if (!seen.add(e.name)) continue
                        out.putNextEntry(ZipEntry(e.name))
                        val bytes = if (e.name.endsWith(".class")) framed.getValue(e.name.removeSuffix(".class")) else z.getInputStream(e).use { it.readBytes() }
                        out.write(bytes)
                        out.closeEntry()
                    }
                }
                ZipFile(tmp).use { z ->
                    for (e in z.entries()) {
                        val n = e.name
                        val keep =
                            !e.isDirectory && !n.endsWith(".dex") && n != "AndroidManifest.xml" && n != "resources.arsc" &&
                                !n.startsWith("res/") && !Regex("^META-INF/[^/]+\\.(SF|RSA|DSA|EC|MF)$").matches(n) && n !in seen
                        if (!keep) continue
                        seen += n
                        out.putNextEntry(ZipEntry(n))
                        z.getInputStream(e).use { it.copyTo(out) }
                        out.closeEntry()
                    }
                }
            }
            return activate(info.copy(jarFile = jar.name))
        } finally {
            tmp.delete()
            converted.delete()
        }
    }

    private fun activate(info: ExtensionInfo): LoadedExtension {
        uninstall(info.pkg, deleteMeta = false)
        val ext = load(info)
        File(dir, "${info.pkg}.json").writeText(json.encodeToString(ExtensionInfo.serializer(), info))
        return ext
    }

    private fun downloadTo(
        url: String,
        tmp: File,
    ) {
        download.newCall(Request.Builder().url(url).build()).execute().use { res ->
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
    }

    @Synchronized
    fun uninstall(
        pkg: String,
        deleteMeta: Boolean = true,
    ) {
        val ext = loaded.remove(pkg)
        if (ext != null) {
            sources.entries.removeIf { it.value.second == pkg }
            animeSources.entries.removeIf { it.value.second == pkg }
            runCatching { ext.loader.close() }
            val jar = File(dir, ext.info.jarFile)
            if (!jar.delete()) jar.deleteOnExit()
        }
        if (deleteMeta) File(dir, "$pkg.json").delete()
    }

    /** Re-create a extension's source objects (after its settings changed). */
    fun reloadSources(pkg: String) {
        val ext = loaded[pkg] ?: return
        if (ext.info.kind == "anime") {
            val freshAnime = instantiateAnime(ext.info, ext.loader)
            animeSources.entries.removeIf { it.value.second == pkg }
            ext.animeSources = freshAnime
            freshAnime.forEach { animeSources[it.id] = it to pkg }
            return
        }
        val fresh = instantiate(ext.info, ext.loader)
        sources.entries.removeIf { it.value.second == pkg }
        ext.sources = fresh
        fresh.forEach { sources[it.id] = it to pkg }
    }

    private fun load(info: ExtensionInfo): LoadedExtension {
        val jar = File(dir, info.jarFile)
        if (!jar.exists()) throw ExtensionError("Missing jar ${info.jarFile}")
        val loader = URLClassLoader(arrayOf(jar.toURI().toURL()), Extensions::class.java.classLoader)
        val ext =
            try {
                if (info.kind == "anime") {
                    LoadedExtension(info, loader, emptyList(), instantiateAnime(info, loader))
                } else {
                    LoadedExtension(info, loader, instantiate(info, loader))
                }
            } catch (e: Throwable) {
                loader.close()
                throw e
            }
        loaded[info.pkg] = ext
        ext.sources.forEach { sources[it.id] = it to info.pkg }
        ext.animeSources.forEach { animeSources[it.id] = it to info.pkg }
        return ext
    }

    private fun instantiateAnime(
        info: ExtensionInfo,
        loader: ClassLoader,
    ): List<AnimeCatalogueSource> {
        val out = mutableListOf<AnimeCatalogueSource>()
        for (className in info.classes) {
            val obj =
                try {
                    Class.forName(className, true, loader).getDeclaredConstructor().newInstance()
                } catch (e: Throwable) {
                    val cause = (e as? java.lang.reflect.InvocationTargetException)?.targetException ?: e
                    throw ExtensionError("Could not start $className: ${cause::class.java.simpleName}: ${cause.message}")
                }
            when (obj) {
                is AnimeSourceFactory -> obj.createSources().filterIsInstance<AnimeCatalogueSource>().forEach(out::add)
                is AnimeCatalogueSource -> out += obj
                is AnimeSource -> {}
                else -> throw ExtensionError("$className is not an anime source")
            }
        }
        return out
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
        val info =
            JarFile(file).use { jar ->
                val entry = jar.getJarEntry("AndroidManifest.xml") ?: throw ExtensionError("No AndroidManifest.xml in extension")
                jar.getInputStream(entry).use { parseManifest(it, expectedPkg) }
            }
        return info.copy(jarFile = file.name)
    }

    private fun parseManifest(
        input: java.io.InputStream,
        expectedPkg: String,
    ): ExtensionInfo {
        val ns = "http://schemas.android.com/apk/res/android"
        val factory =
            DocumentBuilderFactory.newInstance().apply {
                isNamespaceAware = true
                setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
                isExpandEntityReferences = false
            }
        val doc = factory.newDocumentBuilder().parse(input)
        fun Element.android(name: String) = getAttributeNS(ns, name).ifEmpty { getAttribute("android:$name") }
        val manifest = doc.documentElement
        val pkg = manifest.getAttribute("package")
        if (pkg != expectedPkg) throw ExtensionError("Package mismatch ($pkg)")
        val features = manifest.getElementsByTagName("uses-feature")
        val featureNames = (0 until features.length).map { (features.item(it) as Element).android("name") }
        val isAnime = "tachiyomi.animeextension" in featureNames
        if (!isAnime && "tachiyomi.extension" !in featureNames) throw ExtensionError("Not a Tachiyomi or Aniyomi extension")

        val meta = mutableMapOf<String, String>()
        val app = manifest.getElementsByTagName("application").item(0) as? Element
        val label = app?.android("label").orEmpty()
        val metaNodes = app?.getElementsByTagName("meta-data")
        if (metaNodes != null) {
            for (i in 0 until metaNodes.length) {
                val m = metaNodes.item(i) as Element
                meta[m.android("name")] = m.android("value")
            }
        }
        val versionName = manifest.android("versionName")
        val versionCode = manifest.android("versionCode").toLongOrNull() ?: 0
        if (isAnime) {
            val lib = meta["aniyomix.extensionLib"]?.toDoubleOrNull()?.takeIf { it != 0.0 } ?: versionName.substringBeforeLast('.').toDoubleOrNull() ?: 0.0
            if (lib !in ANIME_LIBS) throw ExtensionError("Unsupported anime extension library version $lib (supported ${ANIME_LIBS.joinToString()})")
            val classes =
                (meta["tachiyomi.animeextension.class"] ?: throw ExtensionError("Extension has no source class"))
                    .split(';')
                    .map { it.trim() }
                    .filter { it.isNotEmpty() }
                    .map { if (it.startsWith(".")) pkg + it else it }
            return ExtensionInfo(
                pkg = pkg,
                name = (meta["aniyomix.name"] ?: label).removePrefix("Aniyomi: "),
                versionName = versionName,
                versionCode = versionCode,
                libVersion = lib.toString(),
                lang = pkg.split('.').getOrElse(4) { "all" },
                nsfw = meta["tachiyomi.animeextension.nsfw"] == "1" || (meta["aniyomix.contentWarning"]?.toIntOrNull() ?: 0) > 0,
                classes = classes,
                jarFile = "",
                kind = "anime",
            )
        }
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
            jarFile = "",
        )
    }
}
