package tachiyomiweb.subtitles

import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.util.Base64

/**
 * Players show WebVTT best (browsers nothing else), so every kind of text subtitle is turned into a clean one:
 * WebVTT itself, SRT, ASS/SSA, TTML, SAMI, MicroDVD and SBV. The Android app compiles this file too
 * (apps/native/app/build.gradle.kts), and src/lib/ownSubtitles.ts does the same for a file opened on the website:
 * test/subtitles holds what both must make of tricky files.
 */
object Subtitles {
    /** Times in milliseconds; `settings` are WebVTT's own (where the words go). */
    private class Cue(val start: Int, var end: Int, val settings: String, val body: String)

    private const val TIME = "(?:(\\d{1,3}):)?(\\d{1,2}):(\\d{1,2})(?:[.,](\\d{1,3}))?"
    private val time = Regex(TIME)
    private val timeLine = Regex("^\\s*$TIME\\s*-->\\s*$TIME(.*)$")
    private val sbvLine = Regex("^$TIME,$TIME$")
    private val microDvd = Regex("^\\{(\\d+)\\}\\{(\\d+)\\}(.*)$")
    private val anyTag = Regex("<[^>]*>")

    /** "m 0 0 l 57 0 57 8 0 8": an ASS vector drawing that a converter upstream kept as words. */
    private val drawing = Regex("^m\\s+-?[\\d.]+\\s+-?[\\d.]+(\\s+([mnlbspc]|-?[\\d.]+))*$", RegexOption.IGNORE_CASE)
    private val startsBold = Regex("^(?:<[^>]*>)*<b>")

    fun toVtt(raw: String): String {
        val text = raw.removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n').trimStart()
        val lines = text.split('\n')
        return when {
            text.startsWith("WEBVTT") -> finish(vttHeader(lines), timed(lines, vtt = true))
            Regex("(?im)^\\[events\\]").containsMatchIn(text) -> finish("WEBVTT", ass(lines))
            Regex("^<[^>]*>?[\\s\\S]{0,2000}?<(?:\\w+:)?tt[\\s>]|^<(?:\\w+:)?tt[\\s>]").containsMatchIn(text) -> finish("WEBVTT", ttml(text))
            Regex("(?i)<sync\\s").containsMatchIn(text) -> finish("WEBVTT", sami(text))
            microDvd.matches(lines[0]) -> finish("WEBVTT", microDvd(lines))
            sbvLine.matches(lines[0].trim()) -> finish("WEBVTT", sbv(lines))
            else -> finish("WEBVTT", timed(lines, vtt = false))
        }
    }

    /** Files that aren't UTF-8 are read as what the site says they are, else as Western European. */
    fun decode(bytes: ByteArray, charset: Charset? = null): String {
        fun starts(a: Int, b: Int) = bytes.size > 1 && bytes[0] == a.toByte() && bytes[1] == b.toByte()
        if (starts(0xFF, 0xFE)) return String(bytes, Charsets.UTF_16LE)
        if (starts(0xFE, 0xFF)) return String(bytes, Charsets.UTF_16BE)
        return try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: CharacterCodingException) {
            String(bytes, charset?.takeIf { it != Charsets.UTF_8 } ?: Charset.forName("windows-1252"))
        }
    }

    /** The words of a "data:" address. */
    fun fromDataUrl(url: String): String {
        val data = url.substringAfter(',')
        if (url.substringBefore(',').endsWith(";base64")) return decode(Base64.getMimeDecoder().decode(URLDecoder.decode(data.replace("+", "%2B"), "UTF-8")))
        return URLDecoder.decode(data.replace("+", "%2B"), "UTF-8")
    }

    private fun ms(h: String, m: String, s: String, f: String) =
        ((h.ifEmpty { "0" }.toInt() * 60 + m.toInt()) * 60 + s.toInt()) * 1000 + f.padEnd(3, '0').toInt()

    private fun ms(t: String): Int? = time.matchEntire(t.trim())?.destructured?.let { (h, m, s, f) -> ms(h, m, s, f) }

    private fun stamp(ms: Int) = "%02d:%02d:%02d.%03d".format(java.util.Locale.ROOT, ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, ms % 1000)

    /** What a line says once its ASS tags are read: the words (null: none), and where on screen they go. */
    private class Read(val words: String?, val an: Int?, val pos: Pair<Double, Double>?)

    /**
     * Reads the tags out of a line. ASS's {\an8} and the like turn up in SRT and WebVTT too. Drawing mode ({\p1} up
     * to {\p0}) draws the boxes behind signs with commands such as "m 0 0 l 57 0": not words, so left out.
     */
    private fun read(raw: String, ass: Boolean = false): Read {
        val sb = StringBuilder()
        var draws = false
        var an: Int? = null
        var pos: Pair<Double, Double>? = null
        var i = 0
        while (i < raw.length) {
            val close = if (raw[i] == '{' && (ass || raw.startsWith("{\\", i))) raw.indexOf('}', i) else -1
            if (close >= 0) {
                val tags = raw.substring(i + 1, close)
                Regex("\\\\p(\\d+)").findAll(tags).lastOrNull()?.let { draws = it.groupValues[1].toInt() > 0 }
                Regex("\\\\a(\\d+)").find(tags)?.let { an = ssaAlign(it.groupValues[1].toInt()) }
                Regex("\\\\an([1-9])").find(tags)?.let { an = it.groupValues[1].toInt() }
                Regex("\\\\(?:pos|move)\\(\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)").find(tags)?.let {
                    val x = it.groupValues[1].toDoubleOrNull()
                    val y = it.groupValues[2].toDoubleOrNull()
                    if (x != null && y != null) pos = x to y
                }
                i = close + 1
                continue
            }
            if (!draws) sb.append(raw[i])
            i++
        }
        val text = if (ass) sb.toString().replace("&", "&amp;").replace("<", "&lt;") else sb.toString()
        val words = text
            .replace("\\h", " ")
            .replace(Regex("\\\\[Nn]|<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("&quot;|&#34;"), "\"")
            .replace(Regex("&apos;|&#0?39;"), "'")
            .replace(Regex("</?[BIU]>")) { it.value.lowercase() }
            .replace(Regex("<(?!/?[a-zA-Z]|\\d+:)"), "&lt;")
            .split('\n').map { it.replace(Regex("[ \\t]+"), " ").trim() }.filter { it.isNotEmpty() }
        val bare = words.map { it.replace(anyTag, "").replace("&nbsp;", " ").trim() }.filter { it.isNotEmpty() }
        return Read(words.joinToString("\n").takeUnless { bare.all(drawing::matches) }, an, pos)
    }

    /** SSA's own numbers for where words go (1-3 bottom, 5-7 top, 9-11 middle), as ASS's. */
    private fun ssaAlign(a: Int) = if (a >= 9) a - 5 else if (a >= 5) a + 2 else a

    /**
     * WebVTT settings that put words where the file does (bottom centre needs none). Browsers read only the simple
     * ones: a line is always the top of the words, so their height is taken off (6.5% of the picture each).
     */
    private fun settings(an: Int, pos: Pair<Double, Double>?, words: String): String {
        fun pct(v: Double) = "%.2f".format(java.util.Locale.ROOT, v).trimEnd('0').trimEnd('.') + "%"
        val height = (words.count { it == '\n' } + 1) * 6.5
        val side = when (an % 3) { 1 -> " align:start"; 0 -> " align:end"; else -> "" }
        val x = pos?.first ?: when (an % 3) { 1 -> 5.0; 0 -> 95.0; else -> 50.0 }
        val y = pos?.second ?: when (an) { in 7..9 -> 0.0; in 4..6 -> 50.0; else -> 100.0 }
        val top = when (an) { in 7..9 -> y; in 4..6 -> y - height / 2; else -> y - height }
        val line = when {
            pos == null && an <= 3 -> ""
            pos == null && an >= 7 -> " line:0"
            else -> " line:${pct(top.coerceIn(0.0, maxOf(0.0, 100 - height)))}"
        }
        return line + (if (x == 50.0) "" else " position:${pct(x.coerceIn(0.0, 100.0))}") + side
    }

    private fun cue(start: Int?, end: Int?, raw: String, given: String = ""): Cue? {
        val r = read(raw)
        if (start == null || end == null || r.words == null) return null
        return Cue(start, end, given.ifEmpty { r.an?.let { settings(it, null, r.words) }.orEmpty() }, r.words)
    }

    /** What stands before a WebVTT file's first cue: its first line, its styles, an HLS stream's clock. */
    private fun vttHeader(lines: List<String>): String {
        val head = lines.takeWhile { "-->" !in it }
        // the line right above the times is the cue's name
        val named = head.size < lines.size && head.size > 1 && head.last().isNotEmpty()
        return (if (named) head.dropLast(1) else head).joinToString("\n").trim()
    }

    /** WebVTT and SRT: a line with the times, then the words. SRT files are often untidy: gaps in the words, or none between cues. */
    private fun timed(lines: List<String>, vtt: Boolean): List<Cue> {
        val at = lines.indices.filter { "-->" in lines[it] && timeLine.matches(lines[it]) }
        return at.mapIndexedNotNull { n, i ->
            val t = timeLine.matchEntire(lines[i])!!.groupValues
            var words = lines.subList(i + 1, at.getOrElse(n + 1) { lines.size })
            if (vtt) {
                words = words.takeWhile { it.isNotEmpty() }
            } else if (n + 1 < at.size && words.isNotEmpty() && words.last().trim().all(Char::isDigit)) {
                words = words.dropLast(1)
            }
            val given = if (vtt) t[9].trim().replace("align:middle", "align:center") else ""
            cue(ms(t[1], t[2], t[3], t[4]), ms(t[5], t[6], t[7], t[8]), words.joinToString("\n"), if (given.isEmpty()) "" else " $given")
        }
    }

    private fun sbv(lines: List<String>): List<Cue> =
        timed(lines.map { l -> sbvLine.matchEntire(l.trim())?.let { l.trim().replaceFirst(Regex(",(?=\\d+:)"), " --> ") } ?: l }, vtt = true)

    /** {start frame}{end frame}Words|more words, the frame rate in a first line of {1}{1}. */
    private fun microDvd(lines: List<String>): List<Cue> {
        var fps = 23.976
        return lines.mapNotNull { l ->
            val (from, to, words) = microDvd.matchEntire(l.trim())?.destructured ?: return@mapNotNull null
            if (from == to) {
                words.trim().toDoubleOrNull()?.takeIf { it > 0 }?.let { fps = it }
                return@mapNotNull null
            }
            fun at(frame: String) = (frame.toDouble() * 1000 / fps).toInt()
            cue(at(from), at(to), words.replace(Regex("\\{[a-zA-Z]:[^}]*\\}"), "").replace('|', '\n'))
        }
    }

    /** Words marked up as XML or HTML: only the line breaks count. */
    private fun plain(xml: String) = xml.replace(Regex("\\s+"), " ").replace(Regex("(?i)<(?:\\w+:)?br\\b[^>]*>"), "\n").replace(anyTag, "")

    // shortcut: TTML's regions aren't read, so every line goes to the bottom; read displayAlign if a source needs it
    private fun ttml(text: String): List<Cue> {
        fun attr(tag: String, name: String) = Regex("(?:^|[\\s:])$name\\s*=\\s*[\"']([^\"']*)").find(tag)?.groupValues?.get(1)
        val fps = attr(text, "frameRate")?.toDoubleOrNull() ?: 30.0
        val ticks = attr(text, "tickRate")?.toDoubleOrNull() ?: 1.0
        fun at(t: String?): Int? {
            if (t == null) return null
            Regex("^(\\d+:\\d+:\\d+):(\\d+)").find(t)?.let { return ms(it.groupValues[1])?.plus((it.groupValues[2].toInt() * 1000 / fps).toInt()) }
            val (n, unit) = Regex("^([\\d.]+)(h|ms|m|s|f|t)$").find(t.trim())?.destructured ?: return ms(t)
            val each = when (unit) { "h" -> 3600000.0; "m" -> 60000.0; "s" -> 1000.0; "f" -> 1000 / fps; "t" -> 1000 / ticks; else -> 1.0 }
            return n.toDoubleOrNull()?.let { (it * each).toInt() }
        }
        return Regex("<(?:\\w+:)?p\\b([^>]*)(?<!/)>([\\s\\S]*?)</(?:\\w+:)?p>").findAll(text).mapNotNull {
            val (tag, words) = it.destructured
            val start = at(attr(tag, "begin"))
            val end = at(attr(tag, "end")) ?: at(attr(tag, "dur"))?.plus(start ?: 0)
            cue(start, end, plain(words))
        }.toList()
    }

    /** Each SYNC shows its words until the next one, an empty one clears the screen. */
    private fun sami(text: String): List<Cue> {
        val at = Regex("(?i)<sync\\s[^>]*?start\\s*=\\s*[\"']?(\\d{1,9})[^>]*>").findAll(text).toList()
        return at.mapIndexedNotNull { i, m ->
            val next = at.getOrNull(i + 1)
            val start = m.groupValues[1].toInt()
            cue(start, next?.groupValues?.get(1)?.toInt() ?: (start + 4000), plain(text.substring(m.range.last + 1, next?.range?.first ?: text.length)))
        }
    }

    private fun ass(lines: List<String>): List<Cue> {
        var section = ""
        var format = listOf("layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text")
        var styleFormat = emptyList<String>()
        val styleAlign = HashMap<String, Int>()
        var resX = 384.0
        var resY = 288.0
        val cues = ArrayList<Cue>()
        fun names(l: String) = l.substringAfter(':').split(',').map { it.trim().lowercase() }
        for (line in lines) {
            val l = line.trim()
            val key = l.substringBefore(':').lowercase()
            if (l.startsWith("[")) {
                section = l.lowercase()
            } else if (section == "[script info]") {
                val v = l.substringAfter(':', "").trim().toDoubleOrNull()?.takeIf { it > 0 } ?: continue
                if (key == "playresx") resX = v
                if (key == "playresy") resY = v
            } else if (section.startsWith("[v4")) {
                if (key == "format") styleFormat = names(l)
                if (key != "style") continue
                val parts = names(l)
                val name = parts.getOrNull(styleFormat.indexOf("name")) ?: continue
                val align = parts.getOrNull(styleFormat.indexOf("alignment"))?.toIntOrNull() ?: continue
                styleAlign[name] = if (section == "[v4 styles]") ssaAlign(align) else align
            } else if (section == "[events]") {
                if (key == "format") format = names(l)
                if (key != "dialogue") continue
                val parts = l.substringAfter(':').split(',', limit = format.size)
                val r = read(parts.getOrNull(format.indexOf("text")) ?: continue, ass = true)
                val start = ms(parts.getOrNull(format.indexOf("start")).orEmpty()) ?: continue
                val end = ms(parts.getOrNull(format.indexOf("end")).orEmpty()) ?: continue
                val an = r.an ?: styleAlign[parts.getOrNull(format.indexOf("style"))?.trim()?.lowercase()] ?: 2
                if (r.words != null) cues += Cue(start, end, settings(an, r.pos?.let { it.first / resX * 100 to it.second / resY * 100 }, r.words), r.words)
            }
        }
        return cues
    }

    private fun finish(header: String, all: List<Cue>): String {
        // Songs whose every letter is a line of its own make a heap of letters: six different ones within a second or two.
        // shortcut: the song's words go with them; put them together again if someone misses them
        // ("No!" said during the song stays: it has a mark at its end)
        fun short(c: Cue) = c.body.replace(anyTag, "").let { it.length <= 3 && it.last() !in ".,!?…。、！？" }
        val letters = all.filter(::short).groupBy({ it.start / 1000 }, { it.body })
        fun heap(c: Cue) = short(c) && (-1..1).flatMap { letters[c.start / 1000 + it].orEmpty() }.toSet().size >= 6
        // Signs come as several layers (outline, shadow, fill) and, when they move, as one line per picture: one is enough.
        val last = HashMap<String, Cue>()
        val cues = ArrayList<Cue>()
        for (c in all.sortedBy { it.start }) {
            if (c.end <= c.start || heap(c)) continue
            val same = last[c.body]
            if (same != null && c.start <= same.end + 50) {
                same.end = maxOf(same.end, c.end)
            } else {
                last[c.body] = c
                cues += c
            }
        }
        // Signs lose their place in files turned from ASS upstream, which puts them in the middle of what is said:
        // where only some cues are bold, those are the signs, and go to the top.
        fun sign(c: Cue) = startsBold.containsMatchIn(c.body) && "line:" !in c.settings
        val some = cues.count(::sign) * 2 < cues.size
        return header + "\n\n" + cues.joinToString("") {
            "${stamp(it.start)} --> ${stamp(it.end)}${it.settings}${if (some && sign(it)) " line:0" else ""}\n${it.body}\n\n"
        }
    }
}
