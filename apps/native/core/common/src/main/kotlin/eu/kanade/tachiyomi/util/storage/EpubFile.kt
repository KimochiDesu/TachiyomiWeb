package eu.kanade.tachiyomi.util.storage

import android.net.Uri
import mihon.core.common.archive.ArchiveReader
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element
import org.jsoup.parser.Parser
import java.io.Closeable
import java.io.File
import java.io.InputStream

/**
 * Wrapper over ZipFile to load files in epub format.
 */
class EpubFile(private val reader: ArchiveReader) : Closeable by reader {

    /**
     * Path separator used by this epub.
     */
    private val pathSeparator = getPathSeparator()

    /**
     * Returns an input stream for reading the contents of the specified zip file entry.
     */
    fun getInputStream(entryName: String): InputStream? {
        return reader.getInputStream(entryName)
    }

    /**
     * Returns the path of all the images found in the epub file.
     */
    fun getImagesFromPages(): List<String> {
        val ref = getPackageHref()
        val doc = getPackageDocument(ref)
        val pages = getPagesFromDocument(doc)
        return getImagesFromPages(pages, ref)
    }

    /**
     * Returns the path to the package document.
     */
    fun getPackageHref(): String {
        val meta = getInputStream(resolveZipPath("META-INF", "container.xml"))
        if (meta != null) {
            val metaDoc = meta.use { Jsoup.parse(it, null, "", Parser.xmlParser()) }
            val path = metaDoc.getElementsByTag("rootfile").first()?.attr("full-path")
            if (path != null) {
                return path
            }
        }
        return resolveZipPath("OEBPS", "content.opf")
    }

    /**
     * Returns the package document where all the files are listed.
     */
    fun getPackageDocument(ref: String): Document {
        return getInputStream(ref)!!.use { Jsoup.parse(it, null, "", Parser.xmlParser()) }
    }

    /**
     * Returns all the pages from the epub.
     */
    private fun getPagesFromDocument(document: Document): List<String> {
        val pages = document.select("manifest > item")
            .filter { node -> "application/xhtml+xml" == node.attr("media-type") }
            .associateBy { it.attr("id") }

        val spine = document.select("spine > itemref").map { it.attr("idref") }
        return spine.mapNotNull { pages[it] }.map { it.attr("href") }
    }

    /**
     * Returns all the images contained in every page from the epub.
     */
    private fun getImagesFromPages(pages: List<String>, packageHref: String): List<String> {
        val result = mutableListOf<String>()
        val basePath = getParentDirectory(packageHref)
        pages.forEach { page ->
            val entryPath = resolveZipPath(basePath, page)
            val document = getInputStream(entryPath)!!.use { Jsoup.parse(it, null, "") }
            val imageBasePath = getParentDirectory(entryPath)

            document.allElements.forEach {
                when (it.tagName()) {
                    "img" -> result.add(resolveZipPath(imageBasePath, it.attr("src")))
                    "image" -> result.add(resolveZipPath(imageBasePath, it.attr("xlink:href")))
                }
            }
        }

        return result
    }

    // Tachiyomi Web -->

    /** A chapter of a book: its name, and the pages it's made of. */
    class Part(val name: String, val pages: List<String>)

    fun getTitle(): String? = getPackageDocument(getPackageHref()).getElementsByTag("dc:title").first()?.text()?.trim()?.ifEmpty { null }

    /** The cover the book names, or else its first picture. */
    fun getCover(): InputStream? {
        val ref = getPackageHref()
        val doc = getPackageDocument(ref)
        val items = doc.select("manifest > item")
        val id = doc.select("metadata > meta[name=cover]").attr("content")
        val item = items.find { "cover-image" in it.attr("properties").split(' ') }
            ?: items.find { it.attr("id") == id && id.isNotEmpty() && it.attr("media-type").startsWith("image/") }
        return item?.let { getInputStream(linkPath(ref, it.attr("href"))) } ?: getImagesFromPages().firstOrNull()?.let(::getInputStream)
    }

    /** The book's chapters as its table of contents has them; none for a book of pictures (a comic). */
    fun getParts(): List<Part> {
        val ref = getPackageHref()
        val doc = getPackageDocument(ref)
        val pages = getPagesFromDocument(doc).map { linkPath(ref, it) }
        var letters = 0
        if (pages.none { p -> letters += getPage(p)?.body()?.text().orEmpty().length; letters >= TEXT_BOOK }) return emptyList()

        val names = getContents(ref, doc)
        // shortcut: chapters that share one page of the book count as one, split at their anchors if such books turn up
        if (pages.count { it in names } < 2) {
            return pages.mapIndexed { i, p -> Part(getPage(p)?.select("h1, h2, h3")?.firstOrNull()?.text().orEmpty().trim().take(120).ifEmpty { "Part ${i + 1}" }, listOf(p)) }
        }
        val parts = mutableListOf<Part>()
        for (p in pages) {
            val name = names[p]
            if (name != null || parts.isEmpty()) {
                parts += Part(name ?: "Beginning", listOf(p))
            } else {
                parts[parts.lastIndex] = parts.last().let { Part(it.name, it.pages + p) }
            }
        }
        return parts
    }

    /** The table of contents: each page's name in it, by path. */
    private fun getContents(ref: String, doc: Document): Map<String, String> {
        val items = doc.select("manifest > item")
        val nav = items.find { "nav" in it.attr("properties").split(' ') }?.let { linkPath(ref, it.attr("href")) }
        val ncx = items.find { it.attr("media-type") == "application/x-dtbncx+xml" }?.let { linkPath(ref, it.attr("href")) }
        val links = buildList {
            nav?.let(::getPage)?.let { page ->
                page.select("nav").sortedByDescending { it.attr("epub:type") == "toc" }.firstOrNull()
                    ?.select("a[href]")?.forEach { add(linkPath(nav, it.attr("href")) to it.text()) }
            }
            if (isEmpty()) {
                ncx?.let(::getInputStream)?.use { Jsoup.parse(it, null, "", Parser.xmlParser()) }
                    ?.select("navPoint")?.forEach { add(linkPath(ncx, it.select("> content").attr("src")) to it.select("> navLabel").text()) }
            }
        }
        // the first name of a page is the chapter's, later ones are places in it
        return links.map { it.first to it.second.trim() }.filter { it.second.isNotEmpty() }.reversed().toMap()
    }

    /** The text of [part] as HTML; its pictures have the address [PICTURES] with their path, and are in the map by it. */
    fun getText(part: Part): Pair<String, Map<String, ByteArray>> {
        val pictures = mutableMapOf<String, ByteArray>()
        val html = part.pages.mapNotNull { path ->
            val page = getPage(path) ?: return@mapNotNull null
            page.select("svg").forEach { svg -> svg.select("image").firstOrNull()?.let { svg.replaceWith(Element("img").attr("src", it.attr("xlink:href").ifEmpty { it.attr("href") })) } }
            page.select("img").forEach { img ->
                val at = linkPath(path, img.attr("src"))
                val url = PICTURES + Uri.encode(at, "/")
                if (url !in pictures) getInputStream(at)?.use { pictures[url] = it.readBytes() }
                img.attr("src", url)
            }
            page.body().html()
        }.joinToString("\n")
        return html to pictures
    }

    /** A page of the book. They're XHTML, where any tag can close itself; read as HTML, `<title/>` would swallow the rest. */
    private fun getPage(path: String): Document? = getInputStream(path)?.use { s ->
        Jsoup.parse(CLOSED.replace(s.readBytes().decodeToString().removePrefix("\uFEFF"), "<$1$2></$1>"))
    }

    /** Where a link on the page [from] leads, without the place on that page. */
    private fun linkPath(from: String, link: String) = resolveZipPath(getParentDirectory(from), Uri.decode(link.substringBefore('#')))

    companion object {
        const val PICTURES = "https://book.invalid/"

        /** fewer letters than this: a comic, whose pages are pictures */
        private const val TEXT_BOOK = 3000
        private val CLOSED = Regex("<(?!(?:area|base|br|col|embed|hr|image|img|input|link|meta|param|source|track|wbr)\\b)([A-Za-z][\\w:-]*)([^<>]*)/>")
    }
    // Tachiyomi Web <--

    /**
     * Returns the path separator used by the epub file.
     */
    private fun getPathSeparator(): String {
        val meta = getInputStream("META-INF\\container.xml")
        return if (meta != null) {
            meta.close()
            "\\"
        } else {
            "/"
        }
    }

    /**
     * Resolves a zip path from base and relative components and a path separator.
     */
    private fun resolveZipPath(basePath: String, relativePath: String): String {
        if (relativePath.startsWith(pathSeparator)) {
            // Path is absolute, so return as-is.
            return relativePath
        }

        var fixedBasePath = basePath.replace(pathSeparator, File.separator)
        if (!fixedBasePath.startsWith(File.separator)) {
            fixedBasePath = "${File.separator}$fixedBasePath"
        }

        val fixedRelativePath = relativePath.replace(pathSeparator, File.separator)
        val resolvedPath = File(fixedBasePath, fixedRelativePath).canonicalPath
        return resolvedPath.replace(File.separator, pathSeparator).substring(1)
    }

    /**
     * Gets the parent directory of a path.
     */
    private fun getParentDirectory(path: String): String {
        val separatorIndex = path.lastIndexOf(pathSeparator)
        return if (separatorIndex >= 0) {
            path.substring(0, separatorIndex)
        } else {
            ""
        }
    }
}
