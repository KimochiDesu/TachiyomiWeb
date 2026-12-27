package eu.kanade.tachiyomi.ui.novel

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode
import kotlin.math.roundToInt

/** A piece of a chapter. [weight]: about how much of the chapter's height it takes, to count how far it was read. */
sealed interface NovelBlock {
    val weight: Float

    data class Words(val text: AnnotatedString, val heading: Boolean = false) : NovelBlock {
        // a paragraph takes at least a line and the space after it
        override val weight get() = text.length + 60f
    }

    data class Picture(val url: String) : NovelBlock {
        override val weight get() = 600f
    }

    data object Line : NovelBlock {
        override val weight get() = 60f
    }
}

private val DROP = setOf("script", "style", "noscript", "iframe", "object", "embed", "form", "input", "button", "select", "textarea", "svg", "head", "template")
private val BLOCK = setOf(
    "p", "div", "section", "article", "main", "header", "footer", "aside", "blockquote", "pre", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tr", "figure", "figcaption", "center", "h1", "h2", "h3", "h4", "h5", "h6",
)
private val HIDDEN = Regex("display\\s*:\\s*none", RegexOption.IGNORE_CASE)
private val SPACES = Regex("[\\s\\u200b\\ufeff]+")

private fun styleOf(tag: String) = when (tag) {
    "b", "strong", "th" -> SpanStyle(fontWeight = FontWeight.Bold)
    "i", "em", "cite" -> SpanStyle(fontStyle = FontStyle.Italic)
    "u", "ins" -> SpanStyle(textDecoration = TextDecoration.Underline)
    "s", "del", "strike" -> SpanStyle(textDecoration = TextDecoration.LineThrough)
    else -> null
}

/** What a source sent for a chapter, as text and pictures only: nothing in it can run or load on its own. */
fun novelBlocks(html: String, webUrl: String?): List<NovelBlock> {
    val body = Jsoup.parse(html, webUrl.orEmpty()).body()
    // some sources send plain text
    if (body.children().isEmpty()) {
        return body.wholeText().lines().map { it.trim() }.filter { it.isNotEmpty() }.map { NovelBlock.Words(AnnotatedString(it)) }
    }
    val out = mutableListOf<NovelBlock>()
    var line = AnnotatedString.Builder()
    var heading = false

    fun flush() {
        val text = line.toAnnotatedString()
        line = AnnotatedString.Builder()
        val from = text.indexOfFirst { !it.isWhitespace() }
        if (from >= 0) out += NovelBlock.Words(text.subSequence(from, text.indexOfLast { !it.isWhitespace() } + 1), heading)
    }

    fun walk(node: Node, styles: List<SpanStyle>) {
        if (node is TextNode) {
            var text = SPACES.replace(node.wholeText, " ")
            val so = line.length
            if (so == 0 || line.toAnnotatedString().text.last().isWhitespace()) text = text.trimStart()
            line.append(buildAnnotatedString { styles.forEach { pushStyle(it) }; append(text) })
        }
        if (node !is Element) return
        val tag = node.normalName()
        if (tag in DROP || HIDDEN.containsMatchIn(node.attr("style"))) return
        when (tag) {
            // sites end their paragraphs with one or two of these
            "br" -> flush()
            "hr" -> {
                flush()
                out += NovelBlock.Line
            }
            "img" -> {
                val url = node.absUrl("src").ifEmpty { node.absUrl("data-src") }
                if (url.startsWith("http")) {
                    flush()
                    out += NovelBlock.Picture(url)
                }
            }
            else -> {
                val block = tag in BLOCK
                if (block) flush()
                val before = heading
                if (tag.length == 2 && tag[0] == 'h' && tag[1].isDigit()) heading = true
                if (tag == "li") line.append("• ")
                val inner = styleOf(tag)?.let { styles + it } ?: styles
                node.childNodes().forEach { walk(it, inner) }
                if (tag == "td" || tag == "th") line.append("  ")
                if (block) flush()
                heading = before
            }
        }
    }
    walk(body, emptyList())
    flush()
    return out
}

/** Where things are in a chapter, as a part of its whole (0..1). */
class NovelPlaces(blocks: List<NovelBlock>) {
    private val starts = blocks.runningFold(0f) { at, b -> at + b.weight }
    private val total = starts.last().coerceAtLeast(1f)

    /** [part] (0..1) into block [index]. */
    fun at(index: Int, part: Float): Float {
        val i = index.coerceIn(0, starts.size - 1)
        val end = starts.getOrElse(i + 1) { starts[i] }
        return (starts[i] + (end - starts[i]) * part.coerceIn(0f, 1f)) / total
    }

    /** The block at [place], and how far into it. */
    fun find(place: Float): Pair<Int, Float> {
        val want = place.coerceIn(0f, 1f) * total
        val i = starts.indexOfLast { it <= want }.coerceIn(0, (starts.size - 2).coerceAtLeast(0))
        val size = (starts.getOrElse(i + 1) { starts[i] } - starts[i]).coerceAtLeast(1f)
        return i to ((want - starts[i]) / size).coerceIn(0f, 1f)
    }

    companion object {
        /** The percent read with [top] to [bottom] on the screen: 0 at the start, 100 once the end shows, as on the website. */
        fun percent(top: Float, bottom: Float): Int = when {
            bottom >= 0.9999f -> 100
            top <= 0f -> 0
            else -> (top / (top + 1 - bottom) * 100).roundToInt().coerceIn(0, 99)
        }
    }
}
