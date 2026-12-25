package eu.kanade.tachiyomi.data.anime

/** Tachiyomi Web: **bold**, *italic*, ~~struck out~~ and ||spoilers|| in messages (as the website's src/lib/marks.ts). */
object TwMarks {

    enum class Mark { Bold, Italic, Strike, Spoiler }

    sealed interface Part
    data class Words(val text: String) : Part
    data class Marked(val mark: Mark, val of: List<Part>) : Part

    // the text touches its signs on the inside: "2 * 3 * 4" is a sum
    private val RE = Regex("""(\|\||\*\*|~~|\*)(?=\S)([\s\S]*?\S)\1""")

    fun parse(text: String): List<Part> {
        val m = RE.find(text) ?: return if (text.isEmpty()) emptyList() else listOf(Words(text))
        val sign = m.groupValues[1]
        var inner = m.groupValues[2]
        var end = m.range.last + 1
        // "**a *b***": the longer sign ends at the last star
        if (sign == "**" && text.getOrNull(end) == '*') {
            inner += "*"
            end++
        }
        val mark = when (sign) {
            "||" -> Mark.Spoiler
            "**" -> Mark.Bold
            "~~" -> Mark.Strike
            else -> Mark.Italic
        }
        val before = text.substring(0, m.range.first)
        return (if (before.isEmpty()) emptyList() else listOf(Words(before))) + Marked(mark, parse(inner)) + parse(text.substring(end))
    }

    /** For previews: without the signs, and without giving a spoiler away. */
    fun plain(text: String): String = parse(text).joinToString("", transform = ::flat)

    private fun flat(p: Part): String = when (p) {
        is Words -> p.text
        is Marked -> if (p.mark == Mark.Spoiler) "(spoiler)" else p.of.joinToString("", transform = ::flat)
    }
}
