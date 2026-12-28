package tachiyomiweb.runner

/** Browsers show only WebVTT subtitles: SRT and ASS/SSA (the usual anime ones) are turned into it. */
object Subtitles {
    fun toVtt(raw: String): String {
        val text = raw.removePrefix("﻿").replace("\r\n", "\n").replace('\r', '\n')
        val head = text.trimStart()
        return when {
            head.startsWith("WEBVTT") -> cleanCues(text)
            head.startsWith("[Script Info]") || head.contains("\n[Events]") -> fromAss(text)
            else -> cleanCues(fromSrt(text))
        }
    }

    /** "m 0 0 l 57 0 57 8 0 8": an ASS vector drawing that a converter upstream kept as words. */
    private val drawing = Regex("^m\\s+-?[\\d.]+\\s+-?[\\d.]+(\\s+([mnlbspc]|-?[\\d.]+))*$", RegexOption.IGNORE_CASE)

    /** A cue with no place of its own, whose words start in bold. */
    private val bold = Regex("(-->[ \\t]*[\\d:.]+)[ \\t]*(\n(?:<[^>]*>)*<b>)")

    /**
     * Some sources send subtitles already turned into WebVTT from styled ASS ones, drawing commands and all:
     * cues that are only a drawing are taken out, and cues repeated with the same time and words show once.
     * ASS's own space and line break (\h, \N) become a space. The place of signs is lost on the way, which puts
     * them in the middle of what is said: where only some cues are bold, those are the signs, and go to the top.
     */
    private fun cleanCues(vtt: String): String {
        val seen = HashSet<String>()
        val blocks = vtt.replace(Regex("(\\\\[hN])+"), " ").split(Regex("\n{2,}")).filter { block ->
            val lines = block.lines()
            val at = lines.indexOfFirst { it.contains("-->") }
            if (at < 0) return@filter true
            val words = lines.drop(at + 1).joinToString("\n") { it.replace(Regex("<[^>]*>"), "").trim() }.trim()
            if (words.isNotEmpty() && words.lines().all { drawing.matches(it.trim()) || it.isBlank() }) return@filter false
            seen.add(lines.drop(at).joinToString("\n"))
        }
        if (blocks.count { bold.containsMatchIn(it) } * 2 >= blocks.count { "-->" in it }) return blocks.joinToString("\n\n")
        return blocks.joinToString("\n\n") { bold.replace(it, "$1 line:0$2") }
    }

    private fun fromSrt(text: String): String {
        val time = Regex("(\\d{1,2}:\\d{2}:\\d{2})[,.](\\d{1,3})")
        val out = StringBuilder("WEBVTT\n\n")
        for (block in text.trim().split(Regex("\n{2,}"))) {
            val lines = block.lines().toMutableList()
            if (lines.firstOrNull()?.trim()?.all { it.isDigit() } == true && lines.size > 1) lines.removeAt(0)
            if (lines.isEmpty() || !lines[0].contains("-->")) continue
            lines[0] = time.replace(lines[0]) { m -> "${m.groupValues[1].padStart(8, '0')}.${m.groupValues[2].padEnd(3, '0')}" }
            out.append(lines.joinToString("\n")).append("\n\n")
        }
        return out.toString()
    }

    private fun assTime(t: String): String {
        // H:MM:SS.cc
        val (h, m, rest) = t.trim().split(':').let { if (it.size == 3) Triple(it[0], it[1], it[2]) else Triple("0", it.getOrElse(0) { "0" }, it.getOrElse(1) { "0" }) }
        val (s, cs) = rest.split('.').let { it[0] to it.getOrElse(1) { "0" } }
        return "%02d:%02d:%02d.%03d".format(h.toInt(), m.toInt(), s.toInt(), (cs.padEnd(2, '0').take(2).toInt()) * 10)
    }

    /** What a Dialogue line's text says once its override tags are read: the words, and where on screen they go. */
    private class AssText(val text: String, val an: Int?, val pos: Pair<Double, Double>?)

    /**
     * Reads ASS override tags out of a line. Drawing mode ({\p1} up to {\p0}) draws shapes with vector commands
     * such as "m 0 0 l 57 0 57 8 0 8": those are boxes behind signs, not words, so they are left out.
     */
    private fun readAssText(raw: String): AssText {
        val sb = StringBuilder()
        var drawing = false
        var an: Int? = null
        var pos: Pair<Double, Double>? = null
        var i = 0
        while (i < raw.length) {
            if (raw[i] == '{') {
                val close = raw.indexOf('}', i)
                if (close < 0) break
                val tags = raw.substring(i + 1, close)
                Regex("\\\\p(\\d+)").findAll(tags).lastOrNull()?.let { drawing = it.groupValues[1].toInt() > 0 }
                Regex("\\\\an([1-9])").find(tags)?.let { an = it.groupValues[1].toInt() }
                Regex("\\\\(?:pos|move)\\(\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)").find(tags)?.let {
                    val x = it.groupValues[1].toDoubleOrNull()
                    val y = it.groupValues[2].toDoubleOrNull()
                    if (x != null && y != null) pos = x to y
                }
                i = close + 1
                continue
            }
            if (!drawing) sb.append(raw[i])
            i++
        }
        val text =
            sb.toString()
                .replace("\\N", "\n")
                .replace("\\n", "\n")
                .replace("\\h", " ")
                .lines()
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .joinToString("\n")
        return AssText(text, an, pos)
    }

    /** WebVTT cue settings that put a line where the ASS file puts it (bottom centre needs none). */
    private fun cueSettings(an: Int, pos: Pair<Double, Double>?, resX: Double, resY: Double): String {
        val lineAlign = when (an) { in 7..9 -> "start"; in 4..6 -> "center"; else -> "end" }
        val posAlign = when (an % 3) { 1 -> "line-left"; 0 -> "line-right"; else -> "center" }
        fun pct(v: Double) = "%.2f".format(java.util.Locale.ROOT, v.coerceIn(0.0, 100.0)).trimEnd('0').trimEnd('.') + "%"
        if (pos != null) {
            return " position:${pct(pos.first / resX * 100)},$posAlign line:${pct(pos.second / resY * 100)},$lineAlign"
        }
        return when (an) {
            in 7..9 -> " line:0 position:${pct(if (an == 7) 5.0 else if (an == 9) 95.0 else 50.0)},$posAlign"
            in 4..6 -> " line:50%,center position:${pct(if (an == 4) 5.0 else if (an == 6) 95.0 else 50.0)},$posAlign"
            1, 3 -> " position:${pct(if (an == 1) 5.0 else 95.0)},$posAlign"
            else -> ""
        }
    }

    private fun fromAss(text: String): String {
        val out = StringBuilder("WEBVTT\n\n")
        var section = ""
        var format: List<String>? = null
        var styleFormat: List<String>? = null
        val styleAlign = HashMap<String, Int>()
        var resX = 384.0
        var resY = 288.0
        data class Cue(val start: String, val end: String, val settings: String, val body: String)
        val cues = LinkedHashSet<Cue>()
        for (line in text.lines()) {
            val l = line.trim()
            if (l.startsWith("[")) {
                section = l.lowercase()
                continue
            }
            when {
                section == "[script info]" -> {
                    val v = l.substringAfter(':', "").trim().toDoubleOrNull()
                    if (v != null && v > 0) {
                        if (l.startsWith("PlayResX:", ignoreCase = true)) resX = v
                        if (l.startsWith("PlayResY:", ignoreCase = true)) resY = v
                    }
                }
                section.startsWith("[v4") && section.contains("styles") -> {
                    if (l.startsWith("Format:", ignoreCase = true)) {
                        styleFormat = l.substringAfter(':').split(',').map { it.trim().lowercase() }
                    } else if (l.startsWith("Style:", ignoreCase = true)) {
                        val sf = styleFormat ?: continue
                        val parts = l.substringAfter(':').split(',').map { it.trim() }
                        val name = parts.getOrNull(sf.indexOf("name")) ?: continue
                        val align = parts.getOrNull(sf.indexOf("alignment"))?.toIntOrNull() ?: continue
                        // SSA (v4) numbers alignments differently: 1-3 bottom, +4 top, +8 middle.
                        styleAlign[name.lowercase()] = if (section == "[v4 styles]") when {
                            align >= 9 -> align - 5
                            align >= 5 -> align + 2
                            else -> align
                        } else align
                    }
                }
                section == "[events]" -> {
                    if (l.startsWith("Format:", ignoreCase = true)) {
                        format = l.substringAfter(':').split(',').map { it.trim().lowercase() }
                        continue
                    }
                    if (!l.startsWith("Dialogue:", ignoreCase = true)) continue
                    val f = format ?: listOf("layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text")
                    val parts = l.substringAfter(':').split(',', limit = f.size)
                    if (parts.size < f.size) continue
                    val read = readAssText(parts[f.indexOf("text")])
                    if (read.text.isEmpty()) continue
                    val style = parts.getOrNull(f.indexOf("style"))?.trim()?.lowercase()
                    val an = read.an ?: styleAlign[style] ?: 2
                    runCatching {
                        cues += Cue(assTime(parts[f.indexOf("start")]), assTime(parts[f.indexOf("end")]), cueSettings(an, read.pos, resX, resY), read.text)
                    }
                }
            }
        }
        // Signs are often drawn as several layered lines (outline, shadow, fill) with the same words: one is enough.
        for (c in cues.sortedBy { it.start }) out.append("${c.start} --> ${c.end}${c.settings}\n${c.body}\n\n")
        return out.toString()
    }
}
